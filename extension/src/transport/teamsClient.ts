import * as http from 'http';
import * as https from 'https';
import { URL } from 'url';
import {
  InboxResponse,
  TeamActivityResponse,
  TeamsHealth,
  TeamSseEvent,
  WorkspaceActivityPayload,
} from '../types';

export interface TeamsClientOptions {
  baseUrl: string;
  sidecarToken?: string;
  timeoutMs?: number;
}

export interface SseSubscription {
  close(): void;
}

export class TeamsClient {
  private baseUrl: string;
  private sidecarToken?: string;
  private timeoutMs: number;

  constructor(opts: TeamsClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.sidecarToken = opts.sidecarToken;
    this.timeoutMs = opts.timeoutMs ?? 8000;
  }

  public updateConfig(baseUrl: string, sidecarToken?: string): void {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.sidecarToken = sidecarToken;
  }

  public getHealth(): Promise<TeamsHealth> {
    return this.requestJson<TeamsHealth>('GET', '/health');
  }

  public getState(includeArchived = true): Promise<WorkspaceActivityPayload> {
    const q = includeArchived ? '1' : '0';
    return this.requestJson<WorkspaceActivityPayload>('GET', `/api/v1/state?include_archived=${q}`);
  }

  public getActivity(teamId: string, archived = false): Promise<TeamActivityResponse> {
    const params = new URLSearchParams({
      team_id: teamId,
      archived: archived ? '1' : '0',
    });
    return this.requestJson<TeamActivityResponse>('GET', `/api/v1/activity?${params.toString()}`);
  }

  public getInbox(teamId: string, agent: string): Promise<InboxResponse> {
    const params = new URLSearchParams({ team_id: teamId, agent });
    return this.requestJson<InboxResponse>('GET', `/api/v1/inbox?${params.toString()}`);
  }

  public approvePlan(teamId: string, workspace?: string): Promise<unknown> {
    return this.requestJson('POST', '/api/v1/plan/approve', { teamId, workspace });
  }

  public sendPlanFeedback(teamId: string, reason: string, workspace?: string): Promise<unknown> {
    return this.requestJson('POST', '/api/v1/plan/feedback', { teamId, reason, workspace });
  }

  public discardPlan(teamId: string, reason?: string, workspace?: string): Promise<unknown> {
    return this.requestJson('POST', '/api/v1/plan/discard', { teamId, reason, workspace });
  }

  public haltTeam(teamId: string, reason?: string, workspace?: string): Promise<unknown> {
    return this.requestJson('POST', '/api/v1/team/halt', { teamId, reason, workspace });
  }

  public resumeTeam(teamId: string, reason?: string, workspace?: string): Promise<unknown> {
    return this.requestJson('POST', '/api/v1/team/resume', { teamId, reason, workspace });
  }

  public deleteTeam(teamId: string, archived = false, workspace?: string): Promise<unknown> {
    return this.requestJson('POST', '/api/v1/team/delete', { teamId, archived, workspace });
  }

  public setFullAccess(fullAccess: boolean): Promise<{ ok: boolean; fullAccess: boolean }> {
    return this.requestJson('POST', '/api/v1/settings', { fullAccess });
  }

  public sendMessage(
    teamId: string,
    from: string,
    to: string,
    content: string,
    taskId?: string,
  ): Promise<unknown> {
    return this.requestJson('POST', '/api/v1/tools/agent_teams_send_message', {
      teamId,
      from,
      to,
      content,
      ...(taskId ? { taskId } : {}),
    });
  }

  public subscribeEvents(
    onEvent: (ev: TeamSseEvent) => void,
    onError?: (err: Error) => void,
  ): SseSubscription {
    let closed = false;
    let activeReq: http.ClientRequest | null = null;
    let retryTimer: NodeJS.Timeout | null = null;
    let backoffMs = 1000;

    const connect = () => {
      if (closed) return;
      const url = new URL(`${this.baseUrl}/api/v1/events`);
      const lib = url.protocol === 'https:' ? https : http;
      const headers: Record<string, string> = {
        Accept: 'text/event-stream',
        'Cache-Control': 'no-cache',
      };
      if (this.sidecarToken) {
        headers['X-Hermes-Sidecar-Token'] = this.sidecarToken;
      }

      const req = lib.request(url, { method: 'GET', headers }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          onError?.(new Error(`SSE HTTP ${res.statusCode ?? 0}`));
          scheduleRetry();
          return;
        }
        backoffMs = 1000;
        let buffer = '';
        let currentData: string[] = [];

        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          buffer += chunk;
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            if (line === '') {
              if (currentData.length > 0) {
                const raw = currentData.join('\n');
                currentData = [];
                try {
                  const parsed = JSON.parse(raw) as TeamSseEvent;
                  onEvent(parsed);
                } catch {
                  // ignore non-JSON keepalive payloads
                }
              }
              continue;
            }
            if (line.startsWith(':')) continue;
            if (line.startsWith('data:')) {
              currentData.push(line.slice(5).trimStart());
            }
          }
        });

        res.on('end', () => {
          if (!closed) scheduleRetry();
        });
        res.on('error', (err) => {
          onError?.(err);
          if (!closed) scheduleRetry();
        });
      });

      req.on('error', (err) => {
        onError?.(err);
        if (!closed) scheduleRetry();
      });

      req.end();
      activeReq = req;
    };

    const scheduleRetry = () => {
      if (closed || retryTimer) return;
      const delay = backoffMs;
      backoffMs = Math.min(backoffMs * 2, 15000);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        connect();
      }, delay);
    };

    connect();

    return {
      close() {
        closed = true;
        if (retryTimer) {
          clearTimeout(retryTimer);
          retryTimer = null;
        }
        if (activeReq) {
          activeReq.destroy();
          activeReq = null;
        }
      },
    };
  }

  private requestJson<T>(method: 'GET' | 'POST', pathAndQuery: string, body?: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      const url = new URL(`${this.baseUrl}${pathAndQuery}`);
      const lib = url.protocol === 'https:' ? https : http;
      const payload = body !== undefined ? JSON.stringify(body) : undefined;

      const headers: Record<string, string> = {
        Accept: 'application/json',
      };
      if (this.sidecarToken) {
        headers['X-Hermes-Sidecar-Token'] = this.sidecarToken;
      }
      if (payload !== undefined) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = String(Buffer.byteLength(payload));
      }

      const req = lib.request(
        url,
        { method, headers, timeout: this.timeoutMs },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            const status = res.statusCode ?? 0;
            if (status < 200 || status >= 300) {
              reject(new Error(`HTTP ${status}: ${text.slice(0, 300)}`));
              return;
            }
            try {
              resolve(JSON.parse(text) as T);
            } catch (err) {
              reject(new Error(`Invalid JSON from ${pathAndQuery}: ${(err as Error).message}`));
            }
          });
        },
      );

      req.on('timeout', () => {
        req.destroy(new Error(`Request timeout (${this.timeoutMs}ms) for ${pathAndQuery}`));
      });
      req.on('error', reject);
      if (payload !== undefined) {
        req.write(payload);
      }
      req.end();
    });
  }
}
