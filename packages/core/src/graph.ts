/**
 * Minimal Microsoft Graph client.
 *
 * Two ways to get a token:
 *   - Provide an `accessToken` string (caller-managed; e.g. from `az account get-access-token`)
 *   - Provide a `tokenProvider` async function we call when we need a token
 *
 * We do NOT do device-code login here — that's the CLI's job. Core stays
 * environment-agnostic so it can be used inside Functions (managed identity)
 * or local dev (az CLI) without dragging msal-node into every consumer.
 */

import { fromGraphStatus, ClawCiamError } from './errors.js';
import { redact } from './redactor.js';

export interface GraphClientOptions {
  baseUrl?: string; // default https://graph.microsoft.com/v1.0
  betaUrl?: string; // default https://graph.microsoft.com/beta
  accessToken?: string;
  tokenProvider?: () => Promise<string>;
  /** override fetch (test injection) */
  fetchImpl?: typeof fetch;
  /** retry config */
  maxRetries?: number;
  /** structured-log callback (already-redacted) */
  onLog?: (entry: GraphLogEntry) => void;
}

export interface GraphLogEntry {
  at: string;
  method: string;
  path: string;
  status: number;
  ms: number;
  retry?: number;
  error?: string;
}

export interface GraphRequestOptions {
  beta?: boolean;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  /** treat 404 as null instead of throwing */
  nullOn404?: boolean;
}

export class GraphClient {
  private readonly baseUrl: string;
  private readonly betaUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly onLog?: (entry: GraphLogEntry) => void;
  private readonly opts: GraphClientOptions;

  constructor(opts: GraphClientOptions = {}) {
    if (!opts.accessToken && !opts.tokenProvider) {
      throw new ClawCiamError('config_invalid', 'GraphClient requires accessToken or tokenProvider');
    }
    this.opts = opts;
    this.baseUrl = opts.baseUrl ?? 'https://graph.microsoft.com/v1.0';
    this.betaUrl = opts.betaUrl ?? 'https://graph.microsoft.com/beta';
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.maxRetries = opts.maxRetries ?? 3;
    this.onLog = opts.onLog;
  }

  private async getToken(): Promise<string> {
    if (this.opts.accessToken) return this.opts.accessToken;
    return this.opts.tokenProvider!();
  }

  private buildUrl(path: string, beta: boolean | undefined, query: GraphRequestOptions['query']): string {
    const root = beta ? this.betaUrl : this.baseUrl;
    const url = new URL(`${root}${path.startsWith('/') ? path : `/${path}`}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v === undefined) continue;
        url.searchParams.set(k, String(v));
      }
    }
    return url.toString();
  }

  async request<T = unknown>(method: string, path: string, body?: unknown, options: GraphRequestOptions = {}): Promise<T> {
    const url = this.buildUrl(path, options.beta, options.query);
    let attempt = 0;
    let lastErr: unknown;

    while (attempt <= this.maxRetries) {
      const start = Date.now();
      let status = 0;
      try {
        const token = await this.getToken();
        const res = await this.fetchImpl(url, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            accept: 'application/json',
            ...(options.headers ?? {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        status = res.status;

        // 429 / 503 → retry with backoff (respect Retry-After if present)
        if (status === 429 || status === 503) {
          const retryAfter = Number(res.headers.get('retry-after') ?? 0);
          const waitMs = (retryAfter > 0 ? retryAfter * 1000 : 250 * Math.pow(2, attempt));
          this.log({ at: new Date().toISOString(), method, path, status, ms: Date.now() - start, retry: attempt });
          await sleep(waitMs);
          attempt++;
          continue;
        }

        if (status === 404 && options.nullOn404) {
          this.log({ at: new Date().toISOString(), method, path, status, ms: Date.now() - start });
          return null as T;
        }

        if (!res.ok) {
          const text = await res.text();
          let parsed: unknown = text;
          try { parsed = JSON.parse(text); } catch { /* ignore */ }
          this.log({ at: new Date().toISOString(), method, path, status, ms: Date.now() - start, error: trim(text) });
          throw fromGraphStatus(status, parsed, `Graph ${method} ${path} -> ${status}`);
        }

        this.log({ at: new Date().toISOString(), method, path, status, ms: Date.now() - start });
        if (status === 204) return undefined as T;
        const ct = res.headers.get('content-type') ?? '';
        if (!ct.includes('application/json')) return undefined as T;
        return await res.json() as T;
      } catch (err) {
        lastErr = err;
        if (err instanceof ClawCiamError) {
          // non-retryable: 4xx other than 429/503
          if (err.code !== 'graph_throttled') throw err;
        }
        // network-level: retry
        attempt++;
        if (attempt > this.maxRetries) break;
        await sleep(250 * Math.pow(2, attempt));
      }
    }
    throw lastErr ?? new ClawCiamError('graph_unknown', 'Graph request failed after retries');
  }

  get<T = unknown>(path: string, options?: GraphRequestOptions) { return this.request<T>('GET', path, undefined, options); }
  post<T = unknown>(path: string, body?: unknown, options?: GraphRequestOptions) { return this.request<T>('POST', path, body, options); }
  patch<T = unknown>(path: string, body?: unknown, options?: GraphRequestOptions) { return this.request<T>('PATCH', path, body, options); }
  put<T = unknown>(path: string, body?: unknown, options?: GraphRequestOptions) { return this.request<T>('PUT', path, body, options); }
  delete<T = unknown>(path: string, options?: GraphRequestOptions) { return this.request<T>('DELETE', path, undefined, options); }

  private log(entry: GraphLogEntry) {
    if (!this.onLog) return;
    try { this.onLog(redact(entry)); } catch { /* swallow */ }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function trim(s: string, n = 500): string {
  return s.length > n ? `${s.slice(0, n)}…[+${s.length - n}]` : s;
}
