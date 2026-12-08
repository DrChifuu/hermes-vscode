import * as vscode from 'vscode';
import { getConfig } from '../config';
import { SyncManager } from '../sync/syncManager';
import { WorkspaceMapping } from '../types';

export type SyncTreeNode =
  | { kind: 'empty' }
  | { kind: 'mapping'; mapping: WorkspaceMapping }
  | { kind: 'detail'; label: string; description: string; icon: string };

export class SyncTreeProvider implements vscode.TreeDataProvider<SyncTreeNode> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<SyncTreeNode | undefined>();
  public readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  constructor(private readonly syncManager: SyncManager) {
    this.syncManager.onDidChange(() => this.refresh());
  }

  public refresh(): void {
    this.onDidChangeTreeDataEmitter.fire(undefined);
  }

  public getTreeItem(node: SyncTreeNode): vscode.TreeItem {
    if (node.kind === 'empty') {
      const item = new vscode.TreeItem(
        'Mapear workspace local ↔ remoto',
        vscode.TreeItemCollapsibleState.None,
      );
      item.iconPath = new vscode.ThemeIcon('add');
      item.command = {
        command: 'hermesTeams.addWorkspaceMapping',
        title: 'Mapear Workspace',
      };
      return item;
    }

    if (node.kind === 'mapping') {
      const m = node.mapping;
      const item = new vscode.TreeItem(m.name, vscode.TreeItemCollapsibleState.Collapsed);
      item.contextValue = 'syncMapping';
      item.description = m.autoSyncOnSave ? 'auto-sync ON' : 'manual';
      item.tooltip = `Local: ${m.localPath}\nRemoto: ${m.remotePath}\nAuto-Sync al guardar: ${m.autoSyncOnSave ? 'Sí' : 'No'}`;
      item.iconPath = new vscode.ThemeIcon(
        m.autoSyncOnSave ? 'sync' : 'folder',
        m.autoSyncOnSave ? new vscode.ThemeColor('charts.green') : undefined,
      );
      return item;
    }

    const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
    item.description = node.description;
    item.iconPath = new vscode.ThemeIcon(node.icon);
    return item;
  }

  public async getChildren(node?: SyncTreeNode): Promise<SyncTreeNode[]> {
    if (!node) {
      const mappings = getConfig().workspaceMappings;
      if (mappings.length === 0) {
        return [{ kind: 'empty' }];
      }
      return mappings.map((mapping) => ({ kind: 'mapping', mapping }));
    }

    if (node.kind === 'mapping') {
      const m = node.mapping;
      const git = await this.syncManager.getGitStatus(m.localPath);
      const last = this.syncManager.getLastSyncTime(m.id);
      const lastStr = last ? new Date(last).toLocaleTimeString() : 'nunca';
      return [
        { kind: 'detail', label: 'Local', description: m.localPath, icon: 'folder-opened' },
        { kind: 'detail', label: 'Remoto', description: m.remotePath, icon: 'remote' },
        {
          kind: 'detail',
          label: 'Git local',
          description: git.ok ? `${git.branch} (${git.dirtyCount} cambios)` : git.branch,
          icon: 'git-branch',
        },
        { kind: 'detail', label: 'Último sync', description: lastStr, icon: 'history' },
      ];
    }

    return [];
  }
}
