import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { TeamsClient } from '../transport/teamsClient';
import { SnapshotMember, TeamSnapshot, WorkspaceActivityPayload } from '../types';
import { computeDagLayout } from './dagLayout';

export class DashboardPanel {
  public static current: DashboardPanel | undefined;

  private readonly panel: vscode.WebviewPanel;
  private readonly extensionUri: vscode.Uri;
  private readonly client: TeamsClient;
  private selectedTeamId: string | undefined;
  private selectedTaskId: string | undefined;
  private payload: WorkspaceActivityPayload = { teams: [], archived: [], archivedCount: 0 };
  private disposables: vscode.Disposable[] = [];

  public static createOrShow(
    extensionUri: vscode.Uri,
    client: TeamsClient,
    payload: WorkspaceActivityPayload,
    teamId?: string,
    taskId?: string,
  ): DashboardPanel {
    if (DashboardPanel.current) {
      DashboardPanel.current.panel.reveal(vscode.ViewColumn.One);
      if (teamId) DashboardPanel.current.selectedTeamId = teamId;
      if (taskId) DashboardPanel.current.selectedTaskId = taskId;
      DashboardPanel.current.updateState(payload);
      return DashboardPanel.current;
    }

    const panel = vscode.window.createWebviewPanel(
      'hermesAgentTeamsDashboard',
      'Hermes Agent Teams',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')],
      },
    );

    const instance = new DashboardPanel(panel, extensionUri, client, payload, teamId, taskId);
    DashboardPanel.current = instance;
    return instance;
  }

  private constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    client: TeamsClient,
    payload: WorkspaceActivityPayload,
    teamId?: string,
    taskId?: string,
  ) {
    this.panel = panel;
    this.extensionUri = extensionUri;
    this.client = client;
    this.payload = payload;
    this.selectedTeamId = teamId;
    this.selectedTaskId = taskId;

    this.panel.webview.html = this.buildHtml();

    this.panel.onDidDispose(() => this.dispose(), null, this.disablesTarget());
    this.panel.webview.onDidReceiveMessage(
      (msg) => {
        void this.handleMessage(msg);
      },
      null,
      this.disposables,
    );
  }

  private disablesTarget(): vscode.Disposable[] {
    return this.disposables;
  }

  public updateState(payload: WorkspaceActivityPayload): void {
    this.payload = payload;
    const allTeams = [...payload.teams, ...payload.archived];
    if (!this.selectedTeamId || !allTeams.some((t) => t.id === this.selectedTeamId)) {
      this.selectedTeamId = allTeams[0]?.id;
    }
    const activeTeam = allTeams.find((t) => t.id === this.selectedTeamId);
    const dag = activeTeam ? computeDagLayout(activeTeam.tasks) : null;

    const ferrisMap: Record<string, string> = {};
    if (activeTeam) {
      for (const m of activeTeam.members) {
        ferrisMap[m.name] = this.resolveFerrisUri(m);
      }
    }

    void this.panel.webview.postMessage({
      type: 'state',
      payload,
      selectedTeamId: this.selectedTeamId,
      selectedTaskId: this.selectedTaskId,
      dag,
      ferrisMap,
    });
  }

  private resolveFerrisUri(member: SnapshotMember): string {
    const role = (member.role || '').toLowerCase();
    let file = 'member-default.png';
    if (member.activity === 'working') {
      file = 'action-working.png';
    } else if (role.includes('lead') || role.includes('captain') || role.includes('coord')) {
      file = 'team-lead.png';
    } else if (role.includes('sec') || role.includes('audit')) {
      file = 'member-security.png';
    } else if (role.includes('qa') || role.includes('test') || role.includes('review')) {
      file = 'member-qa.png';
    } else if (role.includes('design') || role.includes('ui')) {
      file = 'member-designer.png';
    } else if (role.includes('research')) {
      file = 'member-researcher.png';
    } else if (role.includes('data')) {
      file = 'member-data.png';
    } else if (role.includes('doc')) {
      file = 'member-docs.png';
    } else if (role.includes('ops') || role.includes('deploy')) {
      file = 'member-operator.png';
    } else if (role.includes('eng') || role.includes('dev') || role.includes('cod')) {
      file = 'member-engineer.png';
    }
    const uri = vscode.Uri.joinPath(this.extensionUri, 'media', 'ferris', file);
    return this.panel.webview.asWebviewUri(uri).toString();
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<void> {
    const type = String(msg.type || '');
    try {
      if (type === 'ready') {
        this.updateState(this.payload);
        return;
      }
      if (type === 'selectTeam') {
        this.selectedTeamId = String(msg.teamId || '');
        this.selectedTaskId = undefined;
        this.updateState(this.payload);
        await this.pushActivity(this.selectedTeamId);
        return;
      }
      if (type === 'loadActivity') {
        const tid = String(msg.teamId || this.selectedTeamId || '');
        if (tid) await this.pushActivity(tid);
        return;
      }
      if (type === 'loadInbox') {
        const tid = String(msg.teamId || this.selectedTeamId || '');
        const agent = String(msg.agent || '');
        if (tid && agent) {
          const res = await this.client.getInbox(tid, agent);
          void this.panel.webview.postMessage({ type: 'inbox', agent, messages: res.messages });
        }
        return;
      }
      if (type === 'action') {
        const op = String(msg.op || '');
        const teamId = String(msg.teamId || '');
        const workspace = msg.workspace ? String(msg.workspace) : undefined;
        if (!teamId) return;
        if (op === 'approve') await this.client.approvePlan(teamId, workspace);
        else if (op === 'halt') await this.client.haltTeam(teamId, 'Halted from VS Code', workspace);
        else if (op === 'resume') await this.client.resumeTeam(teamId, 'Resumed from VS Code', workspace);
        else if (op === 'feedback') {
          const reason = String(msg.reason || '').trim();
          if (reason) await this.client.sendPlanFeedback(teamId, reason, workspace);
        }
        await vscode.commands.executeCommand('hermesTeams.refreshAll');
        return;
      }
      if (type === 'sendMessage') {
        const teamId = String(msg.teamId || '');
        const to = String(msg.to || '').trim();
        const content = String(msg.content || '').trim();
        if (teamId && to && content) {
          await this.client.sendMessage(teamId, 'captain', to, content);
          await this.pushActivity(teamId);
          void this.panel.webview.postMessage({ type: 'toast', text: `Mensaje enviado a ${to}` });
        }
      }
    } catch (err) {
      void this.panel.webview.postMessage({
        type: 'toast',
        text: `Error: ${(err as Error).message}`,
        error: true,
      });
    }
  }

  private async pushActivity(teamId: string): Promise<void> {
    const allTeams: TeamSnapshot[] = [...this.payload.teams, ...this.payload.archived];
    const team = allTeams.find((t) => t.id === teamId);
    const res = await this.client.getActivity(teamId, Boolean(team?.archived));
    void this.panel.webview.postMessage({ type: 'activity', teamId, events: res.events });
  }

  private buildHtml(): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const csp = [
      `default-src 'none'`,
      `img-src ${this.panel.webview.cspSource}`,
      `style-src 'nonce-${nonce}'`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Hermes Agent Teams</title>
<style nonce="${nonce}">
  :root {
    --bg: var(--vscode-editor-background);
    --fg: var(--vscode-editor-foreground);
    --muted: var(--vscode-descriptionForeground);
    --border: var(--vscode-panel-border, rgba(128,128,128,0.28));
    --card: var(--vscode-sideBar-background, rgba(128,128,128,0.08));
    --accent: var(--vscode-button-background, #007acc);
    --accent-fg: var(--vscode-button-foreground, #ffffff);
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 14px; font-family: var(--vscode-font-family); color: var(--fg); background: var(--bg); font-size: 13px; }
  .topbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; padding-bottom: 10px; border-bottom: 1px solid var(--border); margin-bottom: 12px; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  select, input, button { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--border); border-radius: 4px; padding: 5px 8px; font-size: 12px; }
  button { cursor: pointer; background: var(--accent); color: var(--accent-fg); border-color: transparent; }
  button.secondary { background: var(--card); color: var(--fg); border-color: var(--border); }
  .tabs { display: flex; gap: 6px; margin-bottom: 12px; }
  .tab { background: var(--card); color: var(--fg); border: 1px solid var(--border); padding: 5px 10px; border-radius: 4px; cursor: pointer; }
  .tab.active { background: var(--accent); color: var(--accent-fg); border-color: transparent; }
  .progress { display: flex; height: 8px; border-radius: 4px; overflow: hidden; background: var(--card); margin: 8px 0 12px; }
  .seg-ok { background: #2ea043; }
  .seg-run { background: #2f81f7; }
  .seg-fail { background: #f85149; }
  .dag-wrap { border: 1px solid var(--border); border-radius: 6px; overflow: auto; background: var(--card); padding: 8px; min-height: 160px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
  .card { border: 1px solid var(--border); border-radius: 6px; padding: 10px; background: var(--card); }
  .member-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .ferris { width: 34px; height: 34px; object-fit: contain; }
  .badge { font-size: 11px; padding: 2px 6px; border-radius: 10px; border: 1px solid var(--border); color: var(--muted); }
  .detail-box { margin-top: 12px; border: 1px solid var(--border); border-radius: 6px; padding: 10px; background: var(--card); white-space: pre-wrap; }
  .event-row { border-bottom: 1px solid var(--border); padding: 6px 0; }
  .muted { color: var(--muted); font-size: 12px; }
  #toast { position: fixed; bottom: 12px; right: 12px; padding: 8px 12px; border-radius: 6px; background: var(--accent); color: var(--accent-fg); display: none; }
</style>
</head>
<body>
  <div class="topbar">
    <div class="row">
      <strong>Hermes Agent Teams</strong>
      <select id="teamSelect"></select>
      <span id="phaseBadge" class="badge">-</span>
    </div>
    <div class="row" id="teamActions"></div>
  </div>
  <div id="progressBar" class="progress"></div>
  <div class="tabs">
    <button class="tab active" data-tab="dag">DAG &amp; Tareas</button>
    <button class="tab" data-tab="members">Miembros (Ferris)</button>
    <button class="tab" data-tab="activity">Actividad &amp; Inbox P2P</button>
  </div>
  <div id="content"></div>
  <div id="toast"></div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  let state = { payload: { teams: [], archived: [] }, selectedTeamId: '', selectedTaskId: '', dag: null, ferrisMap: {}, events: [], inbox: [] };
  let activeTab = 'dag';

  const teamSelect = document.getElementById('teamSelect');
  const phaseBadge = document.getElementById('phaseBadge');
  const teamActions = document.getElementById('teamActions');
  const progressBar = document.getElementById('progressBar');
  const content = document.getElementById('content');
  const toastEl = document.getElementById('toast');

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'className') node.className = v;
        else node.setAttribute(k, v);
      }
    }
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showToast(text) {
    toastEl.textContent = text;
    toastEl.style.display = 'block';
    setTimeout(() => { toastEl.style.display = 'none'; }, 3000);
  }

  function getSelectedTeam() {
    const all = [...(state.payload.teams || []), ...(state.payload.archived || [])];
    return all.find(t => t.id === state.selectedTeamId) || all[0] || null;
  }

  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      activeTab = btn.getAttribute('data-tab') || 'dag';
      document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b === btn));
      if (activeTab === 'activity' && state.selectedTeamId) {
        vscode.postMessage({ type: 'loadActivity', teamId: state.selectedTeamId });
      }
      render();
    });
  });

  teamSelect.addEventListener('change', () => {
    state.selectedTeamId = teamSelect.value;
    state.selectedTaskId = '';
    vscode.postMessage({ type: 'selectTeam', teamId: state.selectedTeamId });
  });

  window.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (msg.type === 'state') {
      state.payload = msg.payload;
      state.selectedTeamId = msg.selectedTeamId || '';
      if (msg.selectedTaskId) state.selectedTaskId = msg.selectedTaskId;
      state.dag = msg.dag;
      state.ferrisMap = msg.ferrisMap || {};
      render();
    } else if (msg.type === 'activity') {
      state.events = msg.events || [];
      if (activeTab === 'activity') render();
    } else if (msg.type === 'inbox') {
      state.inbox = msg.messages || [];
      if (activeTab === 'activity') render();
    } else if (msg.type === 'toast') {
      showToast(msg.text || '');
    }
  });

  function render() {
    const all = [...(state.payload.teams || []), ...(state.payload.archived || [])];
    teamSelect.replaceChildren();
    if (all.length === 0) {
      teamSelect.appendChild(el('option', { value: '' }, 'Sin equipos'));
      phaseBadge.textContent = 'idle';
      teamActions.replaceChildren();
      progressBar.replaceChildren();
      content.replaceChildren(el('div', { className: 'card muted' }, 'No hay equipos activos ni archivados en hermes-teamsd.'));
      return;
    }

    for (const t of all) {
      const opt = el('option', { value: t.id }, (t.archived ? '[Archivado] ' : '') + t.name);
      if (t.id === state.selectedTeamId) opt.selected = true;
      teamSelect.appendChild(opt);
    }

    const team = getSelectedTeam();
    if (!team) return;

    const phase = team.halted ? 'halted' : team.phase;
    phaseBadge.textContent = phase + ' · ' + team.stats.completed + '/' + team.stats.total;

    teamActions.replaceChildren();
    if (!team.archived) {
      if (phase === 'staged') {
        const b = el('button', {}, 'Aprobar Plan');
        b.addEventListener('click', () => vscode.postMessage({ type: 'action', op: 'approve', teamId: team.id, workspace: team.workspace }));
        teamActions.appendChild(b);
      } else if (phase === 'running') {
        const b = el('button', { className: 'secondary' }, 'Detener');
        b.addEventListener('click', () => vscode.postMessage({ type: 'action', op: 'halt', teamId: team.id, workspace: team.workspace }));
        teamActions.appendChild(b);
      } else if (phase === 'halted') {
        const b = el('button', {}, 'Reanudar');
        b.addEventListener('click', () => vscode.postMessage({ type: 'action', op: 'resume', teamId: team.id, workspace: team.workspace }));
        teamActions.appendChild(b);
      }
    }

    progressBar.replaceChildren();
    const total = Math.max(1, team.stats.total);
    if (team.stats.completed > 0) {
      const s = el('div', { className: 'seg-ok' });
      s.style.width = ((team.stats.completed / total) * 100) + '%';
      progressBar.appendChild(s);
    }
    if (team.stats.inProgress > 0) {
      const s = el('div', { className: 'seg-run' });
      s.style.width = ((team.stats.inProgress / total) * 100) + '%';
      progressBar.appendChild(s);
    }
    if (team.stats.failed > 0) {
      const s = el('div', { className: 'seg-fail' });
      s.style.width = ((team.stats.failed / total) * 100) + '%';
      progressBar.appendChild(s);
    }

    content.replaceChildren();
    if (activeTab === 'dag') renderDag(team);
    else if (activeTab === 'members') renderMembers(team);
    else renderActivity(team);
  }

  function statusColor(status) {
    if (status === 'completed') return '#2ea043';
    if (status === 'in_progress' || status === 'claimed') return '#2f81f7';
    if (status === 'failed') return '#f85149';
    return '#8b949e';
  }

  function renderDag(team) {
    const wrap = el('div', { className: 'dag-wrap' });
    const dag = state.dag;
    if (!dag || !dag.nodes || dag.nodes.length === 0) {
      wrap.appendChild(el('div', { className: 'muted' }, 'Este equipo no tiene tareas.'));
      content.appendChild(wrap);
      return;
    }

    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', String(dag.width));
    svg.setAttribute('height', String(dag.height));
    svg.setAttribute('viewBox', '0 0 ' + dag.width + ' ' + dag.height);

    for (const edge of dag.edges) {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', edge.path);
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', 'rgba(140,140,140,0.55)');
      p.setAttribute('stroke-width', '1.6');
      svg.appendChild(p);
    }

    for (const node of dag.nodes) {
      const g = document.createElementNS(ns, 'g');
      g.style.cursor = 'pointer';
      g.addEventListener('click', () => {
        state.selectedTaskId = node.id;
        render();
      });

      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', String(node.x));
      rect.setAttribute('y', String(node.y));
      rect.setAttribute('width', String(node.width));
      rect.setAttribute('height', String(node.height));
      rect.setAttribute('rx', '6');
      rect.setAttribute('fill', 'var(--vscode-editor-background)');
      rect.setAttribute('stroke', node.id === state.selectedTaskId ? '#f0883e' : statusColor(node.status));
      rect.setAttribute('stroke-width', node.id === state.selectedTaskId ? '2.4' : '1.5');
      g.appendChild(rect);

      const title = document.createElementNS(ns, 'text');
      title.setAttribute('x', String(node.x + 10));
      title.setAttribute('y', String(node.y + 22));
      title.setAttribute('fill', 'var(--vscode-editor-foreground)');
      title.setAttribute('font-size', '12');
      title.setAttribute('font-weight', '600');
      const label = (node.id + ': ' + node.subject).slice(0, 26);
      title.textContent = label;
      g.appendChild(title);

      const sub = document.createElementNS(ns, 'text');
      sub.setAttribute('x', String(node.x + 10));
      sub.setAttribute('y', String(node.y + 44));
      sub.setAttribute('fill', 'var(--vscode-descriptionForeground)');
      sub.setAttribute('font-size', '11');
      sub.textContent = (node.status + ' · ' + node.assignee).slice(0, 28);
      g.appendChild(sub);

      svg.appendChild(g);
    }

    wrap.appendChild(svg);
    content.appendChild(wrap);

    const selected = (team.tasks || []).find(t => t.id === state.selectedTaskId) || (team.tasks || [])[0];
    if (selected) {
      const box = el('div', { className: 'detail-box' });
      box.appendChild(el('strong', {}, selected.id + ' — ' + selected.subject));
      box.appendChild(el('div', { className: 'muted' }, 'Estado: ' + selected.status + ' · Asignado: ' + selected.assignee + ' · Tipo: ' + selected.kind));
      if (selected.description) box.appendChild(el('p', {}, selected.description));
      if (selected.output) box.appendChild(el('pre', {}, selected.output.slice(0, 2000)));
      content.appendChild(box);
    }
  }

  function renderMembers(team) {
    const grid = el('div', { className: 'grid' });
    for (const m of team.members || []) {
      const card = el('div', { className: 'card' });
      const head = el('div', { className: 'member-head' });
      const imgUrl = state.ferrisMap[m.name];
      if (imgUrl) {
        head.appendChild(el('img', { className: 'ferris', src: imgUrl, alt: m.name }));
      }
      const meta = el('div');
      meta.appendChild(el('strong', {}, m.name));
      meta.appendChild(el('div', { className: 'muted' }, m.role + ' · ' + m.activity));
      head.appendChild(meta);
      card.appendChild(head);
      card.appendChild(el('div', { className: 'muted' }, 'Modelo: ' + (m.model || 'heredado')));
      card.appendChild(el('div', { className: 'muted' }, 'Tareas: ' + m.completedTasks + '/' + m.totalTasks + (m.unread ? ' · ' + m.unread + ' sin leer' : '')));
      if (m.currentTask) card.appendChild(el('div', {}, 'Actual: ' + m.currentTask));
      grid.appendChild(card);
    }
    content.appendChild(grid);
  }

  function renderActivity(team) {
    const composer = el('div', { className: 'card row' });
    const toSel = el('select');
    for (const m of team.members || []) {
      toSel.appendChild(el('option', { value: m.name }, m.name));
    }
    const input = el('input', { placeholder: 'Enviar mensaje P2P al agente...', style: 'flex:1;min-width:180px;' });
    const sendBtn = el('button', {}, 'Enviar');
    sendBtn.addEventListener('click', () => {
      if (!toSel.value || !input.value.trim()) return;
      vscode.postMessage({ type: 'sendMessage', teamId: team.id, to: toSel.value, content: input.value.trim() });
      input.value = '';
    });
    const refreshBtn = el('button', { className: 'secondary' }, 'Actualizar');
    refreshBtn.addEventListener('click', () => vscode.postMessage({ type: 'loadActivity', teamId: team.id }));
    composer.append(toSel, input, sendBtn, refreshBtn);
    content.appendChild(composer);

    const list = el('div', { className: 'card', style: 'margin-top:10px;' });
    if (!state.events || state.events.length === 0) {
      list.appendChild(el('div', { className: 'muted' }, 'Sin eventos recientes. Pulsa Actualizar.'));
    } else {
      for (const ev of state.events.slice(0, 60)) {
        const row = el('div', { className: 'event-row' });
        row.appendChild(el('strong', {}, (ev.member || 'system') + ' ' + (ev.tool || ev.kind || '')));
        row.appendChild(el('div', {}, ev.summary || ''));
        list.appendChild(row);
      }
    }
    content.appendChild(list);
  }

  vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
  }

  public dispose(): void {
    DashboardPanel.current = undefined;
    this.panel.dispose();
    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
  }
}
