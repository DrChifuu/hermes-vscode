import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDagLayout } from '../out/views/dagLayout.js';

test('computeDagLayout handles empty task list', () => {
  const res = computeDagLayout([]);
  assert.equal(res.nodes.length, 0);
  assert.equal(res.edges.length, 0);
  assert.equal(res.hasCycle, false);
});

test('computeDagLayout lays out linear chain across increasing columns', () => {
  const tasks = [
    { id: 't1', subject: 'Init', status: 'completed', kind: 'work', assignee: 'a', dependencies: [], waitingOn: [], unlocks: ['t2'], depth: 0, updatedAt: 1 },
    { id: 't2', subject: 'Build', status: 'in_progress', kind: 'implementation', assignee: 'b', dependencies: ['t1'], waitingOn: [], unlocks: ['t3'], depth: 1, updatedAt: 2 },
    { id: 't3', subject: 'Verify', status: 'pending', kind: 'verification', assignee: 'c', dependencies: ['t2'], waitingOn: ['t2'], unlocks: [], depth: 2, updatedAt: 3 },
  ];
  const res = computeDagLayout(tasks);
  assert.equal(res.hasCycle, false);
  assert.equal(res.nodes.length, 3);
  assert.equal(res.edges.length, 2);
  const byId = new Map(res.nodes.map((n) => [n.id, n]));
  assert.equal(byId.get('t1').depth, 0);
  assert.equal(byId.get('t2').depth, 1);
  assert.equal(byId.get('t3').depth, 2);
  assert.ok(byId.get('t1').x < byId.get('t2').x);
  assert.ok(byId.get('t2').x < byId.get('t3').x);
});

test('computeDagLayout handles diamond DAG', () => {
  const tasks = [
    { id: 't1', subject: 'Start', status: 'completed', kind: 'work', assignee: 'a', dependencies: [], waitingOn: [], unlocks: ['t2', 't3'], depth: 0, updatedAt: 1 },
    { id: 't2', subject: 'Left', status: 'completed', kind: 'work', assignee: 'b', dependencies: ['t1'], waitingOn: [], unlocks: ['t4'], depth: 1, updatedAt: 2 },
    { id: 't3', subject: 'Right', status: 'in_progress', kind: 'work', assignee: 'c', dependencies: ['t1'], waitingOn: [], unlocks: ['t4'], depth: 1, updatedAt: 3 },
    { id: 't4', subject: 'Join', status: 'pending', kind: 'integration', assignee: 'd', dependencies: ['t2', 't3'], waitingOn: ['t3'], unlocks: [], depth: 2, updatedAt: 4 },
  ];
  const res = computeDagLayout(tasks);
  assert.equal(res.hasCycle, false);
  assert.equal(res.edges.length, 4);
  const byId = new Map(res.nodes.map((n) => [n.id, n]));
  assert.equal(byId.get('t2').depth, 1);
  assert.equal(byId.get('t3').depth, 1);
  assert.equal(byId.get('t4').depth, 2);
});

test('computeDagLayout guards against cycles without infinite loop', () => {
  const tasks = [
    { id: 'a', subject: 'A', status: 'pending', kind: 'work', assignee: 'x', dependencies: ['b'], waitingOn: ['b'], unlocks: ['b'], depth: 0, updatedAt: 1 },
    { id: 'b', subject: 'B', status: 'pending', kind: 'work', assignee: 'y', dependencies: ['a'], waitingOn: ['a'], unlocks: ['a'], depth: 1, updatedAt: 2 },
  ];
  const res = computeDagLayout(tasks);
  assert.equal(res.hasCycle, true);
  assert.equal(res.nodes.length, 2);
});
