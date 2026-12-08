import * as http from 'http';
import * as https from 'https';
import { URL } from 'url';
import {
  WebuiExtensionsStatus,
  WebuiModelsResponse,
  WebuiSession,
  WebuiSkill,
} from '../types';

export class WebuiClient {
  private baseUrl: string;
  private timeoutMs: number;

  constructor(baseUrl: string, timeoutMs = 8000) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
  }

  public updateBaseUrl(baseUrl: string): void {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  public getModels(): Promise<WebuiModelsResponse> {
    return this.getJson<WebuiModelsResponse>('/api/models');
  }

  public async getSkills(): Promise<WebuiSkill[]> {
    const res = await this.getJson<{ skills?: WebuiSkill[] }>('/api/skills');
    return res.skills ?? [];
  }

  public async getSessions(limit = 15): Promise<WebuiSession[]> {
    const res = await this.getJson<{ sessions?: WebuiSession[] }>(`/api/sessions?limit=${limit}`);
    return res.sessions ?? [];
  }

  public getExtensionsStatus(): Promise<WebuiExtensionsStatus> {
    return this.getJson<WebuiExtensionsStatus>('/api/extensions/status');
  }

  private getJson<T>(pathAndQuery: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const url = new URL(`${this.baseUrl}${pathAndQuery}`);
      const lib = url.protocol === 'https:' ? https : http;
      const req = lib.request(
        url,
        { method: 'GET', headers: { Accept: 'application/json' }, timeout: this.timeoutMs },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            const status = res.statusCode ?? 0;
            if (status < 200 || status >= 300) {
              reject(new Error(`HTTP ${status}: ${text.slice(0, 200)}`));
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
      req.end();
    });
  }
}
