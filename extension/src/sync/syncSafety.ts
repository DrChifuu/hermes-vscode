import * as path from 'path';

/**
 * Immutable exclusion list: secrets, keys, VCS metadata, and heavy build outputs.
 * Always appended to rsync invocations regardless of user configuration.
 */
export const HARD_EXCLUDES: readonly string[] = [
  '.git/',
  'node_modules/',
  'target/',
  '.venv/',
  '__pycache__/',
  'dist/',
  '.env',
  '.env.*',
  'auth.json',
  '*.pem',
  '*.key',
  '*.jks',
  '*.keystore',
  '*.p12',
  'id_rsa*',
  'id_ed25519*',
  'secrets.yaml',
  'secrets.json',
];

export function validateSshHost(host: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = host.trim();
  if (!trimmed) {
    return { ok: false, error: 'SSH host cannot be empty' };
  }
  if (trimmed.startsWith('-')) {
    return { ok: false, error: 'SSH host cannot start with "-"' };
  }
  if (trimmed.length > 253) {
    return { ok: false, error: 'SSH host exceeds maximum length' };
  }
  if (!/^[a-zA-Z0-9._@:-]+$/.test(trimmed)) {
    return { ok: false, error: 'SSH host contains forbidden characters' };
  }
  return { ok: true, value: trimmed };
}

export function validateRemotePath(remotePath: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = remotePath.trim();
  if (!trimmed) {
    return { ok: false, error: 'Remote path cannot be empty' };
  }
  if (!trimmed.startsWith('/') && !trimmed.startsWith('~/')) {
    return { ok: false, error: 'Remote path must start with "/" or "~/"' };
  }
  if (trimmed.includes('..')) {
    return { ok: false, error: 'Remote path cannot contain ".."' };
  }
  if (/[\x00-\x1f;&|$`><(){}"'\\]/.test(trimmed)) {
    return { ok: false, error: 'Remote path contains forbidden characters' };
  }
  return { ok: true, value: trimmed };
}

export function isHardExcludedRelPath(relPath: string): boolean {
  const parts = relPath.replace(/\\/g, '/').split('/').filter(Boolean);
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (
      lower === '.git' ||
      lower === 'node_modules' ||
      lower === 'target' ||
      lower === '.venv' ||
      lower === '__pycache__' ||
      lower === 'dist' ||
      lower === '.env' ||
      lower === 'auth.json' ||
      lower === 'secrets.yaml' ||
      lower === 'secrets.json'
    ) {
      return true;
    }
    if (
      lower.startsWith('.env.') ||
      lower.startsWith('id_rsa') ||
      lower.startsWith('id_ed25519')
    ) {
      return true;
    }
    if (
      lower.endsWith('.pem') ||
      lower.endsWith('.key') ||
      lower.endsWith('.jks') ||
      lower.endsWith('.keystore') ||
      lower.endsWith('.p12')
    ) {
      return true;
    }
  }
  return false;
}

export interface RsyncArgsOptions {
  direction: 'push' | 'pull';
  localPath: string;
  remotePath: string;
  sshHost: string;
  sshPort?: number;
  dryRun?: boolean;
  deleteExtraneous?: boolean;
  extraExcludes?: string[];
}

export function buildSafeRsyncArgs(opts: RsyncArgsOptions): string[] {
  const hostCheck = validateSshHost(opts.sshHost);
  if (!hostCheck.ok) {
    throw new Error(hostCheck.error);
  }
  const pathCheck = validateRemotePath(opts.remotePath);
  if (!pathCheck.ok) {
    throw new Error(pathCheck.error);
  }

  const args: string[] = ['-az', '--itemize-changes'];
  if (opts.dryRun) {
    args.push('--dry-run');
  }
  if (opts.deleteExtraneous) {
    args.push('--delete');
  }

  // Always apply immutable secret & build exclusions first.
  const seen = new Set<string>();
  for (const pat of HARD_EXCLUDES) {
    seen.add(pat);
    args.push('--exclude', pat);
  }
  if (opts.extraExcludes) {
    for (const raw of opts.extraExcludes) {
      const pat = raw.trim();
      if (pat && !seen.has(pat) && !/[\x00-\x1f]/.test(pat)) {
        seen.add(pat);
        args.push('--exclude', pat);
      }
    }
  }
  // Honor repository .gitignore automatically.
  args.push('--filter=:- .gitignore');

  const sshParts = ['ssh', '-o', 'BatchMode=yes'];
  if (opts.sshPort && opts.sshPort > 0 && opts.sshPort <= 65535) {
    sshParts.push('-p', String(Math.floor(opts.sshPort)));
  }
  args.push('-e', sshParts.join(' '));

  const normalizedLocal = path.resolve(opts.localPath).replace(/\/+$/, '') + '/';
  const normalizedRemote = `${hostCheck.value}:${pathCheck.value.replace(/\/+$/, '')}/`;

  if (opts.direction === 'push') {
    args.push(normalizedLocal, normalizedRemote);
  } else {
    args.push(normalizedRemote, normalizedLocal);
  }
  return args;
}

/**
 * Pure parser for ~/.ssh/config content returning usable Host aliases (ignoring wildcards).
 */
export function parseSshConfigHosts(content: string): string[] {
  const hosts: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const match = /^Host\s+(.+)$/i.exec(line);
    if (!match) continue;
    for (const token of match[1].split(/\s+/)) {
      const clean = token.trim();
      if (!clean || clean.includes('*') || clean.includes('?') || clean.startsWith('!')) {
        continue;
      }
      if (validateSshHost(clean).ok && !seen.has(clean)) {
        seen.add(clean);
        hosts.push(clean);
      }
    }
  }
  return hosts;
}
