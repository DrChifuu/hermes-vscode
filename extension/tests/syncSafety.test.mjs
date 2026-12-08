import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HARD_EXCLUDES,
  buildSafeRsyncArgs,
  isHardExcludedRelPath,
  validateRemotePath,
  validateSshHost,
} from '../out/sync/syncSafety.js';

test('validateSshHost rejects option injection and shell metacharacters', () => {
  assert.equal(validateSshHost('-oProxyCommand=id').ok, false);
  assert.equal(validateSshHost('orangepi; rm -rf /').ok, false);
  assert.equal(validateSshHost('').ok, false);
  assert.equal(validateSshHost('orangepi').ok, true);
  assert.equal(validateSshHost('root@192.168.2.100').ok, true);
});

test('validateRemotePath rejects traversal and shell metacharacters', () => {
  assert.equal(validateRemotePath('../etc/passwd').ok, false);
  assert.equal(validateRemotePath('/opt/app;whoami').ok, false);
  assert.equal(validateRemotePath('relative/dir').ok, false);
  assert.equal(validateRemotePath('/opt/hermes-agent-teams').ok, true);
  assert.equal(validateRemotePath('~/workspace/app').ok, true);
});

test('isHardExcludedRelPath always blocks secrets and build directories', () => {
  for (const p of [
    '.env',
    'api/.env.local',
    'config/auth.json',
    'android/release.jks',
    'ssh/id_ed25519',
    'certs/tls.pem',
    '.git/config',
    'node_modules/esbuild/index.js',
    'crates/target/release/bin',
  ]) {
    assert.equal(isHardExcludedRelPath(p), true, `Expected excluded: ${p}`);
  }
  assert.equal(isHardExcludedRelPath('src/extension.ts'), false);
  assert.equal(isHardExcludedRelPath('README.md'), false);
});

test('buildSafeRsyncArgs includes all immutable excludes and gitignore filter', () => {
  const args = buildSafeRsyncArgs({
    direction: 'push',
    localPath: '/tmp/local-repo',
    remotePath: '/opt/remote-repo',
    sshHost: 'orangepi',
    sshPort: 2222,
    dryRun: true,
  });

  assert.ok(args.includes('--dry-run'));
  assert.ok(args.includes('--filter=:- .gitignore'));
  for (const pat of HARD_EXCLUDES) {
    const idx = args.indexOf(pat);
    assert.ok(idx > 0 && args[idx - 1] === '--exclude', `Missing --exclude ${pat}`);
  }
  assert.throws(() =>
    buildSafeRsyncArgs({
      direction: 'push',
      localPath: '/tmp/local-repo',
      remotePath: '/opt/remote-repo',
      sshHost: '-oProxyCommand=id',
    }),
  );
});
