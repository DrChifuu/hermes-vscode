import * as vscode from 'vscode';
import { SnapshotMember, SnapshotTask, TeamSnapshot, WorkspaceActivityPayload } from '../types';

export type TeamsTreeNode =
  | { kind: 'info'; label: string; description?: string; command?: vscode.Command }
  | { kind: 'team'; team: TeamSnapshot }
  | { kind: 'group'; group: 'members' | 'tasks'; team: TeamSnapshot }
  | { kind: 'member'; team: TeamSnapshot; member: SnapshotMember }
  | { kind: 'task'; team: TeamSnapshot; task: SnapshotTask }
  | { kind: 'archivedRoot'; teams: TeamSnapshot[] };

export class TeamsTreeProvider implements vscode.TreeDataProvider<TeamsTreeNode> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<TeamsTreeNode | undefined>();
  public readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  private payload: WorkspaceActivityPayload = { teams: [], archived: [], archivedCount: 0 };
  private connectionStatus: string = 'Desconectado';
  private connectionError: string | undefined;

  public updateState(payload: WorkspaceActivityPayload, status: string, error?: string): void {
    this.payload = payload;
    this.connectionStatus = status;
    this.connectionError = error;
    this.onDidChangeTreeDataEmitter.fire(undefined);
  }

  public setConnectionStatus(status: string, error?: string): void {
    this.connectionStatus = status;
    this.connectionError = error;
    this.onDidChangeTreeDataEmitter.fire(undefined);
  }

  public getPayload(): WorkspaceActivityPayload {
    return this.payload;
  }

  public getTreeItem(node: TeamsTreeNode): vscode.TreeItem {
    switch (node.kind) {
      case 'info': {
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
        item.description = node.description;
        item.command = node.command;
        item.iconPath = new vscode.ThemeIcon('info');
        return item;
      }
      case 'team': {
        const t = node.team;
        const item = new vscode.TreeItem(
          t.name,
          vscode.TreeItemCollapsibleState.Expanded,
        );
        const phase = t.halted ? 'halted' : t.phase;
        item.description = `${phase} · ${t.stats.completed}/${t.stats.total}`;
        item.tooltip = `${t.name} (${t.id})\nFase: ${phase}\nWorkspace: ${t.workspace ?? '-'}\n${t.description ?? ''}`;
        item.contextValue = t.archived ? 'team:archived' : `team:${phase}`;
        item.iconPath = teamPhaseIcon(phase, t.archived);
        return item;
      }
      case 'group': {
        const count =
          node.group === 'members' ? node.team.members.length : node.team.tasks.length;
        const label = node.group === 'members' ? `Miembros (${count})` : `Tareas (${count})`;
        const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.Collapsed);
        item.iconPath = new vscode.ThemeIcon(node.group === 'members' ? 'organization' : 'checklist');
        return item;
      }
      case 'member': {
        const m = node.member;
        const item = new vscode.TreeItem(m.name, vscode.TreeItemCollapsibleState.None);
        const unread = m.unread > 0 ? ` · ${m.unread} sin leer` : '';
        item.description = `${m.role} · ${m.activity}${unread}`;
        item.tooltip = `${m.name} (${m.role})\nEstado: ${m.status} (${m.activity})\nModelo: ${m.model ?? 'heredado'}\nPolítica: ${m.toolPolicy ?? 'default'}\nTarea actual: ${m.currentTask ?? '-'}`;
        item.iconPath = new vscode.ThemeIcon(
          m.activity === 'working' ? 'sync~spin' : 'account',
          m.activity === 'working'
            ? new vscode.ThemeColor('charts.green')
            : undefined,
        );
        return item;
      }
      case 'task': {
        const tk = node.task;
        const item = new vscode.TreeItem(
          `${tk.id}: ${tk.subject}`,
          vscode.TreeItemCollapsibleState.None,
        );
        item.description = `${tk.status} · ${tk.assignee}`;
        item.tooltip = `${tk.id} — ${tk.subject}\nEstado: ${tk.status}\nAsignado a: ${tk.assignee}\nTipo: ${tk.kind}\n${tk.description ?? ''}`;
        item.iconPath = taskStatusIcon(tk.status);
        item.command = {
          command: 'hermesTeams.openDashboard',
          title: 'Ver en Dashboard',
          arguments: [node.team.id, tk.id],
        };
        return item;
      }
      case 'archivedRoot': {
        const item = new vscode.TreeItem(
          `Archivados (${node.teams.length})`,
          vscode.TreeItemCollapsibleState.Collapsed,
        );
        item.iconPath = new vscode.ThemeIcon('archive');
        return item;
      }
    }
  }

  public getChildren(node?: TeamsTreeNode): TeamsTreeNode[] {
    if (!node) {
      const items: TeamsTreeNode[] = [];
      if (this.connectionError) {
        items.push({
          kind: 'info',
          label: `Conexión: ${this.connectionStatus}`,
          description: this.connectionError,
          command: {
            command: 'hermesTeams.setupWizard',
            title: 'Configurar Conexión',
          },
        });
      }
      if (this.payload.teams.length === 0) {
        items.push({
          kind: 'info',
          label: 'Sin equipos activos',
          description: this.connectionStatus,
          command: {
            command: 'hermesTeams.openDashboard',
            title: 'Abrir Panel',
          },
        });
      } else {
        for (const team of this.payload.teams) {
          items.push({ kind: 'team', team });
        }
      }
      if (this.payload.archived.length > 0) {
        items.push({ kind: 'archivedRoot', teams: this.payload.archived });
      }
      return items;
    }

    if (node.kind === 'team') {
      return [
        { kind: 'group', group: 'members', team: node.team },
        { kind: 'group', group: 'tasks', team: node.team },
      ];
    }
    if (node.kind === 'group') {
      if (node.group === 'members') {
        return node.team.members.map((member) => ({
          kind: 'member',
          team: node.team,
          member,
        }));
      }
      return node.team.tasks.map((task) => ({
        kind: 'task',
        team: node.team,
        task,
      }));
    }
    if (node.kind === 'archivedRoot') {
      return node.teams.map((team) => ({ kind: 'team', team }));
    }
    return [];
  }
}

function teamPhaseIcon(phase: string, archived: boolean): vscode.ThemeIcon {
  if (archived) return new vscode.ThemeIcon('archive');
  switch (phase) {
    case 'running':
      return new vscode.ThemeIcon('pulse', new vscode.ThemeColor('charts.green'));
    case 'staged':
      return new vscode.ThemeIcon('clock', new vscode.ThemeColor('charts.yellow'));
    case 'halted':
      return new vscode.ThemeIcon('debug-pause', new vscode.ThemeColor('charts.orange'));
    case 'completed':
      return new vscode.ThemeIcon('pass', new vscode.ThemeColor('charts.blue'));
    case 'failed':
      return new vscode.ThemeIcon('error', new vscode.ThemeColor('charts.red'));
    default:
      return new vscode.ThemeIcon('hubot');
  }
}

function taskStatusIcon(status: string): vscode.ThemeIcon {
  switch (status) {
    case 'completed':
      return new vscode.ThemeIcon('check', new vscode.ThemeColor('charts.green'));
    case 'in_progress':
    case 'claimed':
      return new vscode.ThemeIcon('sync~spin', new vscode.ThemeColor('charts.blue'));
    case 'failed':
      return new vscode.ThemeIcon('error', new vscode.ThemeColor('charts.red'));
    case 'cancelled':
      return new vscode.ThemeIcon('circle-slash');
    default:
      return new vscode.ThemeIcon('circle-outline');
  }
}
