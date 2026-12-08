import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSshConfigHosts } from '../out/sync/syncSafety.js';

test('parseSshConfigHosts extracts valid aliases and ignores wildcards and comments', () => {
  const sample = `
# Home lab
Host *
  ServerAliveInterval 60

Host orangepi pi-prod
  HostName 192.168.2.100
  User root
  Port 2222

Host *.internal !blocked-host
  User dev

Host pcserver # inline comment
  HostName 192.168.2.104
`;
  const hosts = parseSshConfigHosts(sample);
  assert.deepEqual(hosts, ['orangepi', 'pi-prod', 'pcserver']);
});
