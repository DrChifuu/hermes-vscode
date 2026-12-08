import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { TeamsClient } from '../out/transport/teamsClient.js';

test('TeamsClient fetches health, state, sends auth header, approves plan, and receives SSE', async () => {
  let receivedToken = '';
  let approvedBody = null;

  const server = http.createServer((req, res) => {
    receivedToken = String(req.headers['x-hermes-sidecar-token'] || '');
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'hermes-teamsd',
          version: '0.1.0',
          uptimeSecs: 42,
          authMode: 'TokenV1',
          policies: ['coding'],
          fullAccess: false,
        }),
      );
      return;
    }
    if (req.url?.startsWith('/api/v1/state')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ teams: [], archived: [], archivedCount: 0 }));
      return;
    }
    if (req.url === '/api/v1/plan/approve' && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        approvedBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
      return;
    }
    if (req.url === '/api/v1/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': keep-alive\n\n');
      res.write('event: team_update\ndata: {"teamId":"t-demo","event":"team_approved"}\n\n');
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const client = new TeamsClient({ baseUrl, sidecarToken: 'tok-test-123' });
  try {
    const health = await client.getHealth();
    assert.equal(health.ok, true);
    assert.equal(health.service, 'hermes-teamsd');
    assert.equal(receivedToken, 'tok-test-123');

    const state = await client.getState(true);
    assert.equal(state.archivedCount, 0);

    await client.approvePlan('t-demo', '/root/ws');
    assert.deepEqual(approvedBody, { teamId: 't-demo', workspace: '/root/ws' });

    const sseEvent = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SSE timeout')), 3000);
      const sub = client.subscribeEvents((ev) => {
        clearTimeout(timer);
        sub.close();
        resolve(ev);
      });
    });
    assert.equal(sseEvent.teamId, 't-demo');
    assert.equal(sseEvent.event, 'team_approved');
  } finally {
    server.close();
  }
});
