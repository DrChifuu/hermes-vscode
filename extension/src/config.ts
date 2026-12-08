import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { ConnectionMode, PortableProfile, WorkspaceMapping } from './types';
import { parseSshConfigHosts } from './sync/syncSafety';

const SECRET_TOKEN_KEY = 'hermesTeams.sidecarToken';

export interface HermesConfig {
  connectionMode: ConnectionMode;
  sshHost: string;
  sshPort: number;
  remoteTeamsPort: number;
  remoteWebuiPort: number;
  localTeamsPort: number;
  localWebuiPort: number;
  directTeamsUrl: string;
  directWebuiUrl: string;
  webuiBrowserUrl: string;
  workspaceMappings: WorkspaceMapping[];
  syncAutoDebounceMs: number;
  rustHelperPath: string;
}

export function getConfig(): HermesConfig {
  const cfg = vscode.workspace.getConfiguration('hermesTeams');
  return {
    connectionMode: cfg.get<ConnectionMode>('connectionMode', 'ssh-tunnel'),
    sshHost: cfg.get<string>('sshHost', '').trim(),
    sshPort: cfg.get<number>('sshPort', 0),
    remoteTeamsPort: cfg.get<number>('remoteTeamsPort', 17890),
    remoteWebuiPort: cfg.get<number>('remoteWebuiPort', 8787),
    localTeamsPort: cfg.get<number>('localTeamsPort', 17891),
    localWebuiPort: cfg.get<number>('localWebuiPort', 18787),
    directTeamsUrl: cfg.get<string>('directTeamsUrl', 'http://127.0.0.1:17890').trim(),
    directWebuiUrl: cfg.get<string>('directWebuiUrl', 'http://127.0.0.1:8787').trim(),
    webuiBrowserUrl: cfg.get<string>('webuiBrowserUrl', '').trim(),
    workspaceMappings: cfg.get<WorkspaceMapping[]>('workspaceMappings', []),
    syncAutoDebounceMs: cfg.get<number>('syncAutoDebounceMs', 1500),
    rustHelperPath: cfg.get<string>('rustHelperPath', '').trim(),
  };
}

export function resolveEndpoints(cfg: HermesConfig): { teamsUrl: string; webuiUrl: string } {
  if (cfg.connectionMode === 'ssh-tunnel') {
    return {
      teamsUrl: `http://127.0.0.1:${cfg.localTeamsPort}`,
      webuiUrl: `http://127.0.0.1:${cfg.localWebuiPort}`,
    };
  }
  return {
    teamsUrl: cfg.directTeamsUrl.replace(/\/+$/, ''),
    webuiUrl: cfg.directWebuiUrl.replace(/\/+$/, ''),
  };
}

export async function getSidecarToken(secrets: vscode.SecretStorage): Promise<string | undefined> {
  const token = await secrets.get(SECRET_TOKEN_KEY);
  return token?.trim() || undefined;
}

export async function setSidecarToken(secrets: vscode.SecretStorage, token: string): Promise<void> {
  const trimmed = token.trim();
  if (!trimmed) {
    await secrets.delete(SECRET_TOKEN_KEY);
  } else {
    await secrets.store(SECRET_TOKEN_KEY, trimmed);
  }
}

export function discoverSshHosts(): string[] {
  const sshConfigPath = path.join(os.homedir(), '.ssh', 'config');
  try {
    if (!fs.existsSync(sshConfigPath)) return [];
    const content = fs.readFileSync(sshConfigPath, 'utf8');
    return parseSshConfigHosts(content);
  } catch {
    return [];
  }
}

export function buildPortableProfile(cfg: HermesConfig): PortableProfile {
  return {
    schemaVersion: 1,
    connectionMode: cfg.connectionMode,
    sshHost: cfg.sshHost,
    sshPort: cfg.sshPort,
    remoteTeamsPort: cfg.remoteTeamsPort,
    remoteWebuiPort: cfg.remoteWebuiPort,
    localTeamsPort: cfg.localTeamsPort,
    localWebuiPort: cfg.localWebuiPort,
    directTeamsUrl: cfg.directTeamsUrl,
    directWebuiUrl: cfg.directWebuiUrl,
    webuiBrowserUrl: cfg.webuiBrowserUrl,
    workspaceMappings: cfg.workspaceMappings,
    syncAutoDebounceMs: cfg.syncAutoDebounceMs,
  };
}

export async function applyPortableProfile(profile: PortableProfile): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('hermesTeams');
  const target = vscode.ConfigurationTarget.Global;
  await cfg.update('connectionMode', profile.connectionMode, target);
  await cfg.update('sshHost', profile.sshHost, target);
  await cfg.update('sshPort', profile.sshPort, target);
  await cfg.update('remoteTeamsPort', profile.remoteTeamsPort, target);
  await cfg.update('remoteWebuiPort', profile.remoteWebuiPort, target);
  await cfg.update('localTeamsPort', profile.localTeamsPort, target);
  await cfg.update('localWebuiPort', profile.localWebuiPort, target);
  await cfg.update('directTeamsUrl', profile.directTeamsUrl, target);
  await cfg.update('directWebuiUrl', profile.directWebuiUrl, target);
  await cfg.update('webuiBrowserUrl', profile.webuiBrowserUrl, target);
  await cfg.update('workspaceMappings', profile.workspaceMappings ?? [], target);
  await cfg.update('syncAutoDebounceMs', profile.syncAutoDebounceMs ?? 1500, target);
}
