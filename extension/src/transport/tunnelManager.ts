import { ChildProcess, spawn } from 'child_process';
import * as net from 'net';
import { EventEmitter } from 'events';
import { validateSshHost } from '../sync/syncSafety';

export type TunnelState = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface TunnelOptions {
  sshHost: string;
  sshPort?: number;
  localTeamsPort: number;
  remoteTeamsPort: number;
  localWebuiPort: number;
  remoteWebuiPort: number;
}

export class TunnelManager extends EventEmitter {
  private proc: ChildProcess | null = null;
  private state: TunnelState = 'disconnected';
  private lastError: string | undefined;
  private currentOpts: TunnelOptions | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private disposed = false;

  public getState(): { state: TunnelState; lastError?: string } {
    return { state: this.state, lastError: this.lastError };
  }

  public async start(opts: TunnelOptions): Promise<void> {
    this.disposed = false;
    this.stopInternal();
    this.currentOpts = opts;

    const hostCheck = validateSshHost(opts.sshHost);
    if (!hostCheck.ok) {
      this.setState('error', hostCheck.error);
      throw new Error(hostCheck.error);
    }

    this.setState('connecting');

    const args: string[] = [
      '-N',
      '-o',
      'ExitOnForwardFailure=yes',
      '-o',
      'ServerAliveInterval=30',
      '-o',
      'ServerAliveCountMax=3',
      '-o',
      'BatchMode=yes',
      '-L',
      `127.0.0.1:${opts.localTeamsPort}:127.0.0.1:${opts.remoteTeamsPort}`,
      '-L',
      `127.0.0.1:${opts.localWebuiPort}:127.0.0.1:${opts.remoteWebuiPort}`,
    ];
    if (opts.sshPort && opts.sshPort > 0 && opts.sshPort <= 65535) {
      args.push('-p', String(Math.floor(opts.sshPort)));
    }
    args.push(hostCheck.value);

    const child = spawn('ssh', args, {
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    this.proc = child;

    let stderrBuf = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 2048) {
        stderrBuf = stderrBuf.slice(-2048);
      }
    });

    child.on('exit', (code, signal) => {
      if (this.proc === child) {
        this.proc = null;
      }
      if (this.disposed) return;
      const reason = stderrBuf.trim() || `SSH exited (code=${code}, signal=${signal})`;
      this.setState('error', reason);
      this.scheduleReconnect();
    });

    child.on('error', (err) => {
      if (this.proc === child) {
        this.proc = null;
      }
      if (this.disposed) return;
      this.setState('error', err.message);
      this.scheduleReconnect();
    });

    const ready = await this.waitForPort(opts.localTeamsPort, 8000);
    if (ready && this.proc === child) {
      this.setState('connected');
    } else if (!this.disposed && this.state === 'connecting') {
      this.setState('error', stderrBuf.trim() || `Timed out waiting for tunnel on 127.0.0.1:${opts.localTeamsPort}`);
    }
  }

  public stop(): void {
    this.disposed = true;
    this.stopInternal();
    this.setState('disconnected');
  }

  private stopInternal(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.proc) {
      try {
        this.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      this.proc = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || !this.currentOpts || this.reconnectTimer) return;
    const opts = this.currentOpts;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed) {
        this.start(opts).catch(() => {
          // state already emitted
        });
      }
    }, 5000);
  }

  private setState(state: TunnelState, lastError?: string): void {
    this.state = state;
    this.lastError = lastError;
    this.emit('stateChange', { state, lastError });
  }

  private waitForPort(port: number, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve) => {
      const attempt = () => {
        if (this.disposed || !this.proc) {
          resolve(false);
          return;
        }
        const socket = net.createConnection({ host: '127.0.0.1', port });
        socket.once('connect', () => {
          socket.destroy();
          resolve(true);
        });
        socket.once('error', () => {
          socket.destroy();
          if (Date.now() >= deadline) {
            resolve(false);
          } else {
            setTimeout(attempt, 200);
          }
        });
      };
      attempt();
    });
  }
}
