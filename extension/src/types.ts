export type ConnectionMode = 'ssh-tunnel' | 'direct' | 'https-proxy';

export interface WorkspaceMapping {
  id: string;
  name: string;
  localPath: string;
  remotePath: string;
  autoSyncOnSave: boolean;
  excludePatterns?: string[];
}

export interface PortableProfile {
  schemaVersion: 1;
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
}

export type TaskStatus =
  | 'pending'
  | 'claimed'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type TaskKind =
  | 'requirements'
  | 'implementation'
  | 'verification'
  | 'review'
  | 'repair'
  | 'integration'
  | 'work';

export type MemberStatus = 'active' | 'working' | 'idle' | 'removed' | 'failed';
export type TeamPhase = 'staged' | 'running' | 'completed' | 'halted' | 'failed';

export interface SnapshotTask {
  id: string;
  subject: string;
  description?: string;
  status: TaskStatus;
  kind: TaskKind;
  assignee: string;
  model?: string;
  dependencies: string[];
  waitingOn: string[];
  unlocks: string[];
  depth: number;
  output?: string;
  attempt?: number;
  verdict?: string;
  round?: number;
  activeSince?: number;
  workDurationMs?: number;
  updatedAt: number;
}

export interface SnapshotMember {
  id: string;
  name: string;
  role: string;
  status: MemberStatus;
  activity: 'working' | 'idle' | 'unknown' | string;
  provider?: string;
  model?: string;
  reasoningEffort?: string;
  toolPolicy?: string;
  currentTask?: string;
  assignedTaskIds: string[];
  completedTasks: number;
  totalTasks: number;
  unread: number;
  spawnError?: string;
}

export interface TeamStats {
  total: number;
  completed: number;
  inProgress: number;
  waitingDeps: number;
  pendingReady: number;
  failed: number;
  cancelled: number;
  memberCount: number;
  messageCount: number;
}

export interface TeamSnapshot {
  id: string;
  name: string;
  workspace?: string;
  description?: string;
  captainSessionId: string;
  captainProvider?: string;
  captainModel?: string;
  captainReasoningEffort?: string;
  captainHost?: string;
  phase: TeamPhase | string;
  planReviewState?: string;
  archived: boolean;
  halted: boolean;
  escalated: boolean;
  resolution?: string;
  approvedAt?: number;
  haltedAt?: number;
  haltReason?: string;
  createdAt: number;
  updatedAt: number;
  stats: TeamStats;
  members: SnapshotMember[];
  tasks: SnapshotTask[];
}

export interface WorkspaceActivityPayload {
  teams: TeamSnapshot[];
  archived: TeamSnapshot[];
  archivedCount: number;
}

export interface TeamsHealth {
  ok: boolean;
  service: string;
  version: string;
  uptimeSecs: number;
  authMode: string;
  policies: string[];
  fullAccess: boolean;
}

export interface TeamActivityEvent {
  id: number;
  ts: number;
  teamId?: string;
  member: string;
  subagentId?: string;
  kind: string;
  tool?: string;
  summary: string;
  detail?: string;
  status?: string;
  durationMs?: number;
}

export interface TeamActivityResponse {
  ok: boolean;
  teamId: string;
  members: unknown[];
  events: TeamActivityEvent[];
}

export interface InboxMessage {
  id?: string;
  ts: number;
  from: string;
  to: string;
  content: string;
  taskId?: string;
  read?: boolean;
}

export interface InboxResponse {
  ok: boolean;
  messages: InboxMessage[];
}

export interface TeamSseEvent {
  workspace?: string;
  teamId?: string;
  event?: string;
  [key: string]: unknown;
}

export interface WebuiModelsResponse {
  active_provider?: string;
  default_model?: string;
  groups?: Array<{
    provider: string;
    provider_id: string;
    models: Array<{ id: string; name?: string }>;
  }>;
}

export interface WebuiSkill {
  name: string;
  description?: string;
  category?: string | null;
  disabled?: boolean;
}

export interface WebuiSession {
  session_id: string;
  title?: string;
  workspace?: string;
  model?: string;
  model_provider?: string;
  message_count?: number;
  updated_at?: number;
}

export interface WebuiExtensionsStatus {
  enabled: boolean;
  script_urls?: string[];
}
