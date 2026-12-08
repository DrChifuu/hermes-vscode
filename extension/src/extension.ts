import * as vscode from 'vscode';
import {
  getConfig,
  getSidecarToken,
  resolveEndpoints,
  setSidecarToken,
} from './config';
import {
  addWorkspaceMappingWizard,
  exportPortableProfileCommand,
  importPortableProfileCommand,
  runSetupWizard,
} from './commands/setupWizard';
import { SyncManager } from './sync/syncManager';
import { validateRemotePath, validateSshHost } from './sync/syncSafety';
import { SseSubscription, TeamsClient } from './transport/teamsClient';
import { TunnelManager } from './transport/tunnelManager';
import { WebuiClient } from './transport/webuiClient';
import { WorkspaceMapping } from './types';
import { DashboardPanel } from './views/dashboardPanel';
import { SyncTreeNode, SyncTreeProvider } from './views/syncTreeProvider';
import { TeamsTreeNode, TeamsTreeProvider } from './views/teamsTreeProvider';
import { ToolsTreeProvider } from './views/toolsTreeProvider';

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Hermes Agent Teams');
  const tunnel = new TunnelManager();
  const syncManager = new SyncManager(output);

  const initialCfg = getConfig();
  const initialEndpoints = resolveEndpoints(initialCfg);
  const teamsClient = new TeamsClient({ baseUrl: initialEndpoints.teamsUrl });
  const webuiClient = new WebuiClient(initialEndpoints.webuiUrl);

  const teamsTree = new TeamsTreeProvider();
  const syncTree = new SyncTreeProvider(syncManager);
  const toolsTree = new ToolsTreeProvider();

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = 'hermesTeams.openDashboard';
  statusBar.text = '$(hubot) Hermes: iniciando...';
  statusBar.show();

  let sseSub: SseSubscription | null = null;
  let refreshTimer: NodeJS.Timeout | null = null;

  const updateStatusBar = () => {
    const payload = teamsTree.getPayload();
    const activeTeams = payload.teams.length;
    const working = payload.teams.reduce(
      (acc, t) => acc + t.members.filter((m) => m.activity === 'working').length,
      0,
    );
    const syncIcon = syncManager.isSyncing() ? ' $(sync~spin)' : '';
    if (activeTeams === 0) {
      statusBar.text = `$(hubot) Hermes: 0 activos${syncIcon}`;
    } else {
      statusBar.text = `$(hubot) Hermes: ${activeTeams} eq · ${working} trabajando${syncIcon}`;
    }
    statusBar.tooltip = 'Hermes Agent Teams — Clic para abrir Dashboard';
  };

  syncManager.onDidChange(() => updateStatusBar());

  const refreshAll = async (): Promise<void> => {
    const cfg = getConfig();
    const endpoints = resolveEndpoints(cfg);
    const token = await getSidecarToken(context.secrets);
    teamsClient.updateConfig(endpoints.teamsUrl, token);
    webuiClient.updateBaseUrl(endpoints.webuiUrl);

    try {
      const [health, payload] = await Promise.all([
        teamsClient.getHealth(),
        teamsClient.getState(true),
      ]);
      teamsTree.updateState(payload, 'Conectado');
      DashboardPanel.current?.updateState(payload);
      updateStatusBar();

      const [models, skills, sessions] = await Promise.all([
        webuiClient.getModels().catch(() => null),
        webuiClient.getSkills().catch(() => []),
        webuiClient.getSessions(15).catch(() => []),
      ]);
      toolsTree.update({ health, models, skills, sessions });
    } catch (err) {
      const msg = (err as Error).message;
      teamsTree.setConnectionStatus('Desconectado', msg);
      toolsTree.update({ health: null, models: null, skills: [], sessions: [] });
      statusBar.text = '$(warning) Hermes: desconectado';
      statusBar.tooltip = msg;
    }
  };

  const connectTransport = async (): Promise<void> => {
    if (sseSub) {
      sseSub.close();
      sseSub = null;
    }
    const cfg = getConfig();
    if (cfg.connectionMode === 'ssh-tunnel') {
      if (!cfg.sshHost) {
        teamsTree.setConnectionStatus('Sin configurar', 'Ejecuta "Hermes: Asistente de Conexión"');
        statusBar.text = '$(plug) Hermes: configurar';
        return;
      }
      teamsTree.setConnectionStatus('Conectando túnel SSH...');
      try {
        await tunnel.start({
          sshHost: cfg.sshHost,
          sshPort: cfg.sshPort,
          localTeamsPort: cfg.localTeamsPort,
          remoteTeamsPort: cfg.remoteTeamsPort,
          localWebuiPort: cfg.localWebuiPort,
          remoteWebuiPort: cfg.remoteWebuiPort,
        });
      } catch (err) {
        teamsTree.setConnectionStatus('Error túnel SSH', (err as Error).message);
        return;
      }
    } else {
      tunnel.stop();
    }

    await refreshAll();

    sseSub = teamsClient.subscribeEvents(
      () => {
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
          void refreshAll();
        }, 250);
      },
      (err) => {
        output.appendLine(`[SSE] ${err.message}`);
      },
    );
  };

  context.subscriptions.push(
    output,
    statusBar,
    syncManager,
    vscode.window.registerTreeDataProvider('hermesTeams.teamsView', teamsTree),
    vscode.window.registerTreeDataProvider('hermesTeams.syncView', syncTree),
    vscode.window.registerTreeDataProvider('hermesTeams.toolsView', toolsTree),
    vscode.workspace.onDidSaveTextDocument((doc) => syncManager.handleDocumentSaved(doc)),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('hermesTeams')) {
        syncTree.refresh();
        if (
          e.affectsConfiguration('hermesTeams.connectionMode') ||
          e.affectsConfiguration('hermesTeams.sshHost') ||
          e.affectsConfiguration('hermesTeams.sshPort') ||
          e.affectsConfiguration('hermesTeams.directTeamsUrl')
        ) {
          void connectTransport();
        }
      }
    }),
    vscode.commands.registerCommand('hermesTeams.openDashboard', (teamId?: string | TeamsTreeNode, taskId?: string) => {
      const resolvedTeamId =
        typeof teamId === 'string'
          ? teamId
          : teamId && typeof teamId === 'object' && teamId.kind === 'team'
            ? teamId.team.id
            : undefined;
      DashboardPanel.createOrShow(
        context.extensionUri,
        teamsClient,
        teamsTree.getPayload(),
        resolvedTeamId,
        taskId,
      );
    }),
    vscode.commands.registerCommand('hermesTeams.setupWizard', async () => {
      if (await runSetupWizard()) {
        await connectTransport();
      }
    }),
    vscode.commands.registerCommand('hermesTeams.reconnect', () => connectTransport()),
    vscode.commands.registerCommand('hermesTeams.refreshAll', () => refreshAll()),
    vscode.commands.registerCommand('hermesTeams.approvePlan', async (node?: TeamsTreeNode) => {
      if (node?.kind !== 'team') return;
      await teamsClient.approvePlan(node.team.id, node.team.workspace);
      await refreshAll();
    }),
    vscode.commands.registerCommand('hermesTeams.haltTeam', async (node?: TeamsTreeNode) => {
      if (node?.kind !== 'team') return;
      await teamsClient.haltTeam(node.team.id, 'Halted from VS Code', node.team.workspace);
      await refreshAll();
    }),
    vscode.commands.registerCommand('hermesTeams.resumeTeam', async (node?: TeamsTreeNode) => {
      if (node?.kind !== 'team') return;
      await teamsClient.resumeTeam(node.team.id, 'Resumed from VS Code', node.team.workspace);
      await refreshAll();
    }),
    vscode.commands.registerCommand('hermesTeams.deleteTeam', async (node?: TeamsTreeNode) => {
      if (node?.kind !== 'team') return;
      const confirm = await vscode.window.showWarningMessage(
        `¿Eliminar el equipo "${node.team.name}"?`,
        { modal: true },
        'Eliminar',
      );
      if (confirm !== 'Eliminar') return;
      await teamsClient.deleteTeam(node.team.id, node.team.archived, node.team.workspace);
      await refreshAll();
    }),
    vscode.commands.registerCommand('hermesTeams.sendMessage', async (node?: TeamsTreeNode) => {
      if (node?.kind !== 'team') return;
      const agent = await vscode.window.showQuickPick(
        node.team.members.map((m) => m.name),
        { title: 'Destinatario del mensaje P2P' },
      );
      if (!agent) return;
      const content = await vscode.window.showInputBox({
        title: `Mensaje para ${agent}`,
        prompt: 'Escribe el mensaje P2P',
      });
      if (!content) return;
      await teamsClient.sendMessage(node.team.id, 'captain', agent, content);
      vscode.window.showInformationMessage(`Mensaje enviado a ${agent}.`);
    }),
    vscode.commands.registerCommand('hermesTeams.addWorkspaceMapping', async () => {
      await addWorkspaceMappingWizard();
      syncTree.refresh();
    }),
    vscode.commands.registerCommand('hermesTeams.syncPush', async (node?: SyncTreeNode) => {
      const mapping = await resolveMappingArg(node);
      if (!mapping) return;
      const res = await syncManager.runSync(mapping, 'push', false);
      output.show(true);
      if (res.ok) {
        vscode.window.showInformationMessage(
          `Sync Push (${mapping.name}): ${res.changedFiles.length} cambios aplicados.`,
        );
      } else {
        vscode.window.showErrorMessage(`Sync Push falló: ${res.error}`);
      }
    }),
    vscode.commands.registerCommand('hermesTeams.syncPull', async (node?: SyncTreeNode) => {
      const mapping = await resolveMappingArg(node);
      if (!mapping) return;
      const res = await syncManager.runSync(mapping, 'pull', false);
      output.show(true);
      if (res.ok) {
        vscode.window.showInformationMessage(
          `Sync Pull (${mapping.name}): ${res.changedFiles.length} cambios aplicados.`,
        );
      } else {
        vscode.window.showErrorMessage(`Sync Pull falló: ${res.error}`);
      }
    }),
    vscode.commands.registerCommand('hermesTeams.syncDryRun', async (node?: SyncTreeNode) => {
      const mapping = await resolveMappingArg(node);
      if (!mapping) return;
      const res = await syncManager.runSync(mapping, 'push', true);
      output.show(true);
      if (res.ok) {
        vscode.window.showInformationMessage(
          `Dry-Run (${mapping.name}): ${res.changedFiles.length} archivos cambiarían.`,
        );
      } else {
        vscode.window.showErrorMessage(`Dry-Run falló: ${res.error}`);
      }
    }),
    vscode.commands.registerCommand('hermesTeams.toggleAutoSync', async (node?: SyncTreeNode) => {
      const mapping = await resolveMappingArg(node);
      if (!mapping) return;
      const all = getConfig().workspaceMappings.map((m) =>
        m.id === mapping.id ? { ...m, autoSyncOnSave: !m.autoSyncOnSave } : m,
      );
      await vscode.workspace
        .getConfiguration('hermesTeams')
        .update('workspaceMappings', all, vscode.ConfigurationTarget.Global);
      syncTree.refresh();
    }),
    vscode.commands.registerCommand('hermesTeams.openRemoteTerminal', async (node?: SyncTreeNode) => {
      const cfg = getConfig();
      const hostCheck = validateSshHost(cfg.sshHost);
      if (!hostCheck.ok) {
        vscode.window.showWarningMessage('Configura hermesTeams.sshHost primero.');
        return;
      }
      const mapping = node?.kind === 'mapping' ? node.mapping : undefined;
      const sshArgs: string[] = [];
      if (cfg.sshPort > 0) sshArgs.push('-p', String(cfg.sshPort));
      if (mapping && validateRemotePath(mapping.remotePath).ok) {
        sshArgs.push('-t', hostCheck.value, `cd '${mapping.remotePath}' && exec $SHELL -l`);
      } else {
        sshArgs.push(hostCheck.value);
      }
      const term = vscode.window.createTerminal({
        name: mapping ? `Hermes SSH: ${mapping.name}` : `Hermes SSH: ${hostCheck.value}`,
        shellPath: 'ssh',
        shellArgs: sshArgs,
      });
      term.show();
    }),
    vscode.commands.registerCommand('hermesTeams.openWebui', () => {
      const cfg = getConfig();
      const url = cfg.webuiBrowserUrl || resolveEndpoints(cfg).webuiUrl;
      void vscode.env.openExternal(vscode.Uri.parse(url));
    }),
    vscode.commands.registerCommand('hermesTeams.setSidecarToken', async () => {
      const token = await vscode.window.showInputBox({
        title: 'Sidecar Token (X-Hermes-Sidecar-Token)',
        prompt: 'Se guarda de forma segura en VS Code SecretStorage (dejar vacío para borrar)',
        password: true,
      });
      if (token === undefined) return;
      await setSidecarToken(context.secrets, token);
      vscode.window.showInformationMessage('Sidecar token actualizado en SecretStorage.');
      await refreshAll();
    }),
    vscode.commands.registerCommand('hermesTeams.exportProfile', () => exportPortableProfileCommand()),
    vscode.commands.registerCommand('hermesTeams.importProfile', async () => {
      if (await importPortableProfileCommand()) {
        await connectTransport();
      }
    }),
    {
      dispose() {
        if (sseSub) sseSub.close();
        if (refreshTimer) clearTimeout(refreshTimer);
        tunnel.stop();
      },
    },
  );

  void connectTransport();
}

async function resolveMappingArg(node?: SyncTreeNode): Promise<WorkspaceMapping | undefined> {
  if (node?.kind === 'mapping') return node.mapping;
  const mappings = getConfig().workspaceMappings;
  if (mappings.length === 0) {
    return addWorkspaceMappingWizard();
  }
  if (mappings.length === 1) return mappings[0];
  const pick = await vscode.window.showQuickPick(
    mappings.map((m) => ({ label: m.name, description: `${m.localPath} → ${m.remotePath}`, mapping: m })),
    { title: 'Selecciona el workspace a sincronizar' },
  );
  return pick?.mapping;
}

export function deactivate(): void {
  // All resources cleaned up via context.subscriptions
}
