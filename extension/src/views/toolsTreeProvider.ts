import * as vscode from 'vscode';
import { TeamsHealth, WebuiModelsResponse, WebuiSession, WebuiSkill } from '../types';

export type ToolsTreeNode =
  | { kind: 'section'; id: 'health' | 'skills' | 'sessions' | 'actions'; label: string }
  | { kind: 'item'; label: string; description?: string; tooltip?: string; icon: string; command?: vscode.Command };

export class ToolsTreeProvider implements vscode.TreeDataProvider<ToolsTreeNode> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<ToolsTreeNode | undefined>();
  public readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  private health: TeamsHealth | null = null;
  private models: WebuiModelsResponse | null = null;
  private skills: WebuiSkill[] = [];
  private sessions: WebuiSession[] = [];

  public update(data: {
    health: TeamsHealth | null;
    models: WebuiModelsResponse | null;
    skills: WebuiSkill[];
    sessions: WebuiSession[];
  }): void {
    this.health = data.health;
    this.models = data.models;
    this.skills = data.skills;
    this.sessions = data.sessions;
    this.onDidChangeTreeDataEmitter.fire(undefined);
  }

  public getTreeItem(node: ToolsTreeNode): vscode.TreeItem {
    if (node.kind === 'section') {
      const item = new vscode.TreeItem(
        node.label,
        node.id === 'health' || node.id === 'actions'
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.Collapsed,
      );
      return item;
    }
    const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
    item.description = node.description;
    item.tooltip = node.tooltip ?? node.description;
    item.iconPath = new vscode.ThemeIcon(node.icon);
    item.command = node.command;
    return item;
  }

  public getChildren(node?: ToolsTreeNode): ToolsTreeNode[] {
    if (!node) {
      return [
        { kind: 'section', id: 'health', label: 'Estado del Servidor' },
        { kind: 'section', id: 'actions', label: 'Accesos Rápidos' },
        { kind: 'section', id: 'skills', label: `Skills Hermes (${this.skills.length})` },
        { kind: 'section', id: 'sessions', label: `Sesiones Recientes (${this.sessions.length})` },
      ];
    }

    if (node.kind !== 'section') return [];

    if (node.id === 'health') {
      const items: ToolsTreeNode[] = [];
      if (this.health) {
        items.push({
          kind: 'item',
          label: `hermes-teamsd v${this.health.version}`,
          description: `uptime ${Math.floor(this.health.uptimeSecs / 60)}m · ${this.health.authMode}`,
          icon: 'pass',
        });
      } else {
        items.push({
          kind: 'item',
          label: 'hermes-teamsd desconectado',
          description: 'Clic para configurar',
          icon: 'warning',
          command: { command: 'hermesTeams.setupWizard', title: 'Configurar' },
        });
      }
      if (this.models?.default_model) {
        items.push({
          kind: 'item',
          label: 'Modelo activo',
          description: `${this.models.active_provider ?? ''} · ${this.models.default_model}`,
          icon: 'sparkle',
        });
      }
      return items;
    }

    if (node.id === 'actions') {
      return [
        {
          kind: 'item',
          label: 'Abrir Hermes WebUI / Bocetos',
          icon: 'globe',
          command: { command: 'hermesTeams.openWebui', title: 'Abrir WebUI' },
        },
        {
          kind: 'item',
          label: 'Terminal SSH en servidor',
          icon: 'terminal',
          command: { command: 'hermesTeams.openRemoteTerminal', title: 'Abrir Terminal SSH' },
        },
        {
          kind: 'item',
          label: 'Exportar Perfil Portable (Notebook)',
          icon: 'export',
          command: { command: 'hermesTeams.exportProfile', title: 'Exportar Perfil' },
        },
        {
          kind: 'item',
          label: 'Importar Perfil Portable',
          icon: 'cloud-download',
          command: { command: 'hermesTeams.importProfile', title: 'Importar Perfil' },
        },
      ];
    }

    if (node.id === 'skills') {
      return this.skills.slice(0, 60).map((s) => ({
        kind: 'item',
        label: s.name,
        description: s.disabled ? 'desactivada' : s.category ?? '',
        tooltip: s.description ?? s.name,
        icon: s.disabled ? 'circle-slash' : 'book',
      }));
    }

    if (node.id === 'sessions') {
      return this.sessions.map((s) => ({
        kind: 'item',
        label: s.title || s.session_id,
        description: `${s.model ?? ''} · ${s.message_count ?? 0} msgs`,
        tooltip: `Session: ${s.session_id}\nWorkspace: ${s.workspace ?? '-'}\nModel: ${s.model ?? '-'}`,
        icon: 'comment-discussion',
        command: { command: 'hermesTeams.openWebui', title: 'Abrir WebUI' },
      }));
    }

    return [];
  }
}
