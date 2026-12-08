import * as fs from 'fs';
import * as vscode from 'vscode';
import {
  applyPortableProfile,
  buildPortableProfile,
  discoverSshHosts,
  getConfig,
} from '../config';
import { validateRemotePath, validateSshHost } from '../sync/syncSafety';
import { ConnectionMode, PortableProfile, WorkspaceMapping } from '../types';

export async function runSetupWizard(): Promise<boolean> {
  const modePick = await vscode.window.showQuickPick(
    [
      {
        label: 'Túnel SSH Automático (Recomendado)',
        description: 'Conecta por SSH a Orange Pi sin instalar vscode-server (0 MB extra en la Pi)',
        mode: 'ssh-tunnel' as ConnectionMode,
      },
      {
        label: 'URL Directa (Local / Tailscale / Túnel existente)',
        description: 'Conecta directo a http://127.0.0.1:17890 o IP interna',
        mode: 'direct' as ConnectionMode,
      },
      {
        label: 'Proxy HTTPS (con Sidecar Token opcional)',
        description: 'Conecta mediante reverse proxy HTTPS',
        mode: 'https-proxy' as ConnectionMode,
      },
    ],
    {
      title: 'Hermes Agent Teams — Asistente de Conexión (PC / Notebook)',
      placeHolder: 'Elige cómo conectar con tu servidor Hermes',
    },
  );
  if (!modePick) return false;

  const cfg = vscode.workspace.getConfiguration('hermesTeams');
  await cfg.update('connectionMode', modePick.mode, vscode.ConfigurationTarget.Global);

  if (modePick.mode === 'ssh-tunnel') {
    const discovered = discoverSshHosts();
    const picks: vscode.QuickPickItem[] = discovered.map((h) => ({
      label: h,
      description: 'Detectado en ~/.ssh/config',
    }));
    picks.push({
      label: '$(edit) Escribir host SSH manualmente...',
      description: 'Ej. usuario@192.168.x.x o alias SSH',
    });

    const hostPick = await vscode.window.showQuickPick(picks, {
      title: 'Selecciona el host SSH de tu servidor Hermes',
      placeHolder: discovered.length ? 'Hosts detectados en ~/.ssh/config' : 'Escribe tu host SSH',
    });
    if (!hostPick) return false;

    let sshHost = hostPick.label;
    if (sshHost.startsWith('$(edit)')) {
      const entered = await vscode.window.showInputBox({
        title: 'Host SSH',
        prompt: 'Alias de ~/.ssh/config (ej. orangepi) o usuario@host',
        value: getConfig().sshHost,
        validateInput: (val) => {
          const check = validateSshHost(val);
          return check.ok ? undefined : check.error;
        },
      });
      if (!entered) return false;
      sshHost = entered.trim();
    }

    await cfg.update('sshHost', sshHost, vscode.ConfigurationTarget.Global);
    vscode.window.showInformationMessage(`Hermes configurado en modo túnel SSH hacia "${sshHost}".`);
    return true;
  }

  const directTeamsUrl = await vscode.window.showInputBox({
    title: 'URL de hermes-teamsd',
    value: getConfig().directTeamsUrl,
    prompt: 'Ej. http://127.0.0.1:17890',
  });
  if (!directTeamsUrl) return false;

  const directWebuiUrl = await vscode.window.showInputBox({
    title: 'URL de hermes-webui',
    value: getConfig().directWebuiUrl,
    prompt: 'Ej. http://127.0.0.1:8787',
  });
  if (!directWebuiUrl) return false;

  await cfg.update('directTeamsUrl', directTeamsUrl.trim(), vscode.ConfigurationTarget.Global);
  await cfg.update('directWebuiUrl', directWebuiUrl.trim(), vscode.ConfigurationTarget.Global);
  vscode.window.showInformationMessage('Hermes configurado en modo directo.');
  return true;
}

export async function addWorkspaceMappingWizard(): Promise<WorkspaceMapping | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  let localPath: string | undefined;

  if (folders.length === 1) {
    localPath = folders[0].uri.fsPath;
  } else if (folders.length > 1) {
    const pick = await vscode.window.showQuickPick(
      folders.map((f) => ({ label: f.name, description: f.uri.fsPath })),
      { title: 'Selecciona la carpeta local a sincronizar' },
    );
    localPath = pick?.description;
  } else {
    const selected = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: 'Seleccionar repositorio local',
    });
    localPath = selected?.[0]?.fsPath;
  }
  if (!localPath) return undefined;

  const defaultName = localPath.split(/[\\/]/).filter(Boolean).pop() || 'workspace';
  const name = await vscode.window.showInputBox({
    title: 'Nombre del workspace',
    value: defaultName,
  });
  if (!name) return undefined;

  const remotePath = await vscode.window.showInputBox({
    title: 'Ruta remota en el servidor (ej. Orange Pi)',
    prompt: 'Ej. /opt/hermes-agent-teams o /root/dsh/Nube',
    validateInput: (val) => {
      const check = validateRemotePath(val);
      return check.ok ? undefined : check.error;
    },
  });
  if (!remotePath) return undefined;

  const mapping: WorkspaceMapping = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim(),
    localPath,
    remotePath: remotePath.trim(),
    autoSyncOnSave: false,
  };

  const current = getConfig().workspaceMappings;
  await vscode.workspace
    .getConfiguration('hermesTeams')
    .update('workspaceMappings', [...current, mapping], vscode.ConfigurationTarget.Global);

  vscode.window.showInformationMessage(`Workspace "${mapping.name}" mapeado → ${mapping.remotePath}`);
  return mapping;
}

export async function exportPortableProfileCommand(): Promise<void> {
  const profile = buildPortableProfile(getConfig());
  const uri = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.file('hermes-vscode-profile.json'),
    filters: { JSON: ['json'] },
    saveLabel: 'Exportar perfil (sin secretos)',
  });
  if (!uri) return;
  fs.writeFileSync(uri.fsPath, JSON.stringify(profile, null, 2) + '\n', 'utf8');
  vscode.window.showInformationMessage(
    `Perfil portable guardado en ${uri.fsPath} (listo para importar en tu notebook).`,
  );
}

export async function importPortableProfileCommand(): Promise<boolean> {
  const uris = await vscode.window.showOpenDialog({
    canSelectMany: false,
    filters: { JSON: ['json'] },
    openLabel: 'Importar perfil Hermes',
  });
  if (!uris || uris.length === 0) return false;
  try {
    const raw = fs.readFileSync(uris[0].fsPath, 'utf8');
    const parsed = JSON.parse(raw) as PortableProfile;
    if (parsed.schemaVersion !== 1) {
      throw new Error('schemaVersion no soportada');
    }
    await applyPortableProfile(parsed);
    vscode.window.showInformationMessage('Perfil portable importado correctamente.');
    return true;
  } catch (err) {
    vscode.window.showErrorMessage(`Error al importar perfil: ${(err as Error).message}`);
    return false;
  }
}
