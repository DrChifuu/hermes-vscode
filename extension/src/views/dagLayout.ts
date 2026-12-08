import { SnapshotTask } from '../types';

export interface DagNode {
  id: string;
  subject: string;
  status: string;
  assignee: string;
  kind: string;
  depth: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DagEdge {
  from: string;
  to: string;
  path: string;
}

export interface DagLayoutResult {
  nodes: DagNode[];
  edges: DagEdge[];
  width: number;
  height: number;
  hasCycle: boolean;
}

const NODE_W = 196;
const NODE_H = 62;
const COL_GAP = 56;
const ROW_GAP = 22;
const PAD = 20;

/**
 * Pure topological DAG layout calculator for task dependency graphs.
 * Safe against empty graphs, missing dependency refs, and accidental cycles.
 */
export function computeDagLayout(tasks: SnapshotTask[]): DagLayoutResult {
  if (!tasks || tasks.length === 0) {
    return { nodes: [], edges: [], width: 320, height: 120, hasCycle: false };
  }

  const byId = new Map<string, SnapshotTask>();
  for (const t of tasks) {
    byId.set(t.id, t);
  }

  // Compute depths via Kahn's algorithm to detect cycles cleanly.
  const inDegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const t of tasks) {
    inDegree.set(t.id, 0);
    children.set(t.id, []);
  }

  for (const t of tasks) {
    for (const dep of t.dependencies ?? []) {
      if (!byId.has(dep) || dep === t.id) continue;
      inDegree.set(t.id, (inDegree.get(t.id) ?? 0) + 1);
      children.get(dep)!.push(t.id);
    }
  }

  const depthMap = new Map<string, number>();
  const queue: string[] = [];
  for (const t of tasks) {
    if ((inDegree.get(t.id) ?? 0) === 0) {
      depthMap.set(t.id, 0);
      queue.push(t.id);
    }
  }

  let visited = 0;
  while (queue.length > 0) {
    const id = queue.shift()!;
    visited++;
    const d = depthMap.get(id) ?? 0;
    for (const next of children.get(id) ?? []) {
      const nextDepth = Math.max(depthMap.get(next) ?? 0, d + 1);
      depthMap.set(next, nextDepth);
      const deg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) {
        queue.push(next);
      }
    }
  }

  const hasCycle = visited < tasks.length;
  if (hasCycle) {
    for (const t of tasks) {
      if (!depthMap.has(t.id)) {
        depthMap.set(t.id, Math.max(0, t.depth || 0));
      }
    }
  }

  const columns = new Map<number, SnapshotTask[]>();
  let maxDepth = 0;
  for (const t of tasks) {
    const d = depthMap.get(t.id) ?? 0;
    if (d > maxDepth) maxDepth = d;
    if (!columns.has(d)) columns.set(d, []);
    columns.get(d)!.push(t);
  }

  const nodes: DagNode[] = [];
  const nodeMap = new Map<string, DagNode>();
  let maxRows = 1;

  for (let col = 0; col <= maxDepth; col++) {
    const colTasks = columns.get(col) ?? [];
    if (colTasks.length > maxRows) maxRows = colTasks.length;
    colTasks.forEach((t, rowIdx) => {
      const x = PAD + col * (NODE_W + COL_GAP);
      const y = PAD + rowIdx * (NODE_H + ROW_GAP);
      const node: DagNode = {
        id: t.id,
        subject: t.subject,
        status: t.status,
        assignee: t.assignee,
        kind: t.kind,
        depth: col,
        x,
        y,
        width: NODE_W,
        height: NODE_H,
      };
      nodes.push(node);
      nodeMap.set(t.id, node);
    });
  }

  const edges: DagEdge[] = [];
  for (const t of tasks) {
    const toNode = nodeMap.get(t.id);
    if (!toNode) continue;
    for (const dep of t.dependencies ?? []) {
      const fromNode = nodeMap.get(dep);
      if (!fromNode || dep === t.id) continue;
      const x1 = fromNode.x + fromNode.width;
      const y1 = fromNode.y + fromNode.height / 2;
      const x2 = toNode.x;
      const y2 = toNode.y + toNode.height / 2;
      const dx = Math.max(24, Math.abs(x2 - x1) * 0.45);
      const path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      edges.push({ from: dep, to: t.id, path });
    }
  }

  const width = PAD * 2 + (maxDepth + 1) * NODE_W + maxDepth * COL_GAP;
  const height = PAD * 2 + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP;
  return { nodes, edges, width, height, hasCycle };
}
