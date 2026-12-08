import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { getConfig } from '../config';
import { WorkspaceMapping } from '../types';
import { buildSafeRsyncArgs, isHardExcludedRelPath } from './syncSafety';

export interface GitStatusSummary {
  branch: string;
  dirtyCount: number;
  ok: boolean;
}

export interface SyncResult {
  ok: boolean;
  changedFiles: string[];
  rawOutput: string;
  error?: string;
}

export interface RustScanSummary {
  totalFiles: number;
  totalBytes: number;
  skippedSensitive: number;
  engine: 'rust' | 'ts';
}

export class SyncManager {
  private readonly output: vscode.OutputChannel;
  private readonly lastSyncByMapping = new Map<string, number>();
  private readonly debounceTimers = new Map<string, NodeJS.Timeout>();
  private syncingCount = 0;
  private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();
  public readonly onDidChange = this.onDidChangeEmitter.event;

  constructor(output: vscode.OutputChannel) {
    this.output = output;
  }

  public isSyncing(): boolean {
    return this.syncingCount > 0;
  }

  public getLastSyncTime(mappingId: string): number | undefined {
    return this.lastSyncByMapping.get(mappingId);
  }

  public async getGitStatus(localPath: string): Promise<GitStatusSummary> {
    if (!fs.existsSync(localPath)) {
      return { branch: 'missing', dirtyCount: 0, ok: false };
    }
    try {
      const { stdout, code } = await execSpawn('git', ['status', '--porcelain=v1', '-b'], localPath);
      if (code !== 0) {
        return { branch: 'no-git', dirtyCount: 0, ok: false };
      }
      const lines = stdout.split(/\r?\n/).filter(Boolean);
      const header = lines[0] ?? '';
      const branchMatch = /^##\s+([^\s.]+)/.exec(header);
      const branch = branchMatch ? branchMatch[1] : 'HEAD';
      const dirtyCount = Math.max(0, lines.length - 1);
      return { branch, dirtyCount, ok: true };
    } catch {
      return { branch: 'no-git', dirtyCount: 0, ok: false };
    }
  }

  public async scanWorkspace(localPath: string): Promise<RustScanSummary> {
    const cfg = getConfig();
    const helperBin = cfg.rustHelperPath || 'hermes-vscode-sync';
    try {
      const { stdout, code } = await execSpawn(helperBin, ['scan', '--root', localPath]);
      if (code === 0) {
        const parsed = JSON.parse(stdout) as {
          totalFiles?: number;
          totalBytes?: number;
          skippedSensitive?: number;
        };
        return {
          totalFiles: parsed.totalFiles ?? 0,
          totalBytes: parsed.totalBytes ?? 0,
          skippedSensitive: parsed.skippedSensitive ?? 0,
          engine: 'rust',
        };
      }
    } catch {
      // Fall back to pure TS gracefully (e.g. on a fresh notebook without Rust binary installed)
    }
    return {
      totalFiles: 0,
      totalBytes: 0,
      skippedSensitive: 0,
      engine: 'ts',
    };
  }

  public async runSync(
    mapping: WorkspaceMapping,
    direction: 'push' | 'pull',
    dryRun = false,
  ): Promise<SyncResult> {
    const cfg = getConfig();
    if (!cfg.sshHost) {
      return {
        ok: false,
        changedFiles: [],
        rawOutput: '',
        error: 'Configura hermesTeams.sshHost primero (Hermes: Asistente de Conexión).',
      };
    }

    let args: string[];
    try {
      args = buildSafeRsyncArgs({
        direction,
        localPath: mapping.localPath,
        remotePath: mapping.remotePath,
        sshHost: cfg.sshHost,
        sshPort: cfg.sshPort,
        dryRun,
        deleteExtraneous: false,
        extraExcludes: mapping.excludePatterns,
      });
    } catch (err) {
      return {
        ok: false,
        changedFiles: [],
        rawOutput: '',
        error: (err as Error).message,
      };
    }

    this.syncingCount++;
    this.onDidChangeEmitter.fire();
    const label = `${dryRun ? '[DRY-RUN] ' : ''}${direction.toUpperCase()} ${mapping.name}`;
    this.output.appendLine(`\n=== ${label} (${new Date().toLocaleTimeString()}) ===`);

    try {
      const { stdout, stderr, code } = await execSpawn('rsync', args);
      const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
      if (combined) {
        this.output.appendLine(combined);
      } else {
        this.output.appendLine('(Sin cambios pendientes)');
      }

      const changedFiles = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith('sending ') && !l.startsWith('receiving '));

      if (code !== 0) {
        return {
          ok: false,
          changedFiles,
          rawOutput: combined,
          error: stderr.trim() || `rsync exited with code ${code}`,
        };
      }

      if (!dryRun) {
        this.lastSyncByMapping.set(mapping.id, Date.now());
      }
      return {
        ok: true,
        changedFiles,
        rawOutput: combined,
      };
    } catch (err) {
      const msg = (err as Error).message;
      this.output.appendLine(`ERROR: ${msg}`);
      return { ok: false, changedFiles: [], rawOutput: '', error: msg };
    } finally {
      this.syncingCount = Math.max(0, this.syncingCount - 1);
      this.onDidChangeEmitter.fire();
    }
  }

  public handleDocumentSaved(doc: vscode.TextDocument): void {
    const cfg = getConfig();
    if (!cfg.sshHost) return;
    const savedPath = path.resolve(doc.uri.fsPath);

    for (const mapping of cfg.workspaceMappings) {
      if (!mapping.autoSyncOnSave) continue;
      const root = path.resolve(mapping.localPath);
      if (!savedPath.startsWith(root + path.sep)) continue;

      const rel = path.relative(root, savedPath);
      if (isHardExcludedRelPath(rel)) {
        continue;
      }

      const existing = this.debounceTimers.get(mapping.id);
      if (existing) clearTimeout(existing);

      const delay = Math.max(300, cfg.syncAutoDebounceMs || 1500);
      const timer = setTimeout(() => {
        this.debounceTimers.delete(mapping.id);
        this.runSync(mapping, 'push', false).then((res) => {
          if (!res.ok && res.error) {
            vscode.window.showWarningMessage(`Hermes Auto-Sync (${mapping.name}): ${res.error}`);
          }
        });
      }, delay);
      this.debounceTimers.set(mapping.id, timer);
    }
  }

  public dispose(): void {
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
    this.onDidChangeEmitter.dispose();
  }
}

function execSpawn(
  cmd: string,
  args: string[],
  cwd?: string,
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout?.on('data', (c: Buffer) => out.push(c));
    child.stderr?.on('data', (c: Buffer) => err.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        code: code ?? 1,
      });
    });
  });
}
