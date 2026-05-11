import { describe, it, expect, vi } from 'vitest';
import { GraphClient } from './graph.js';
import { ClawCiamError } from './errors.js';

function mockFetch(handler: (req: { url: string; method: string }) => Promise<Response> | Response) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : (input as URL).toString();
    return handler({ url, method: init?.method ?? 'GET' });
  }) as unknown as typeof fetch;
}

describe('GraphClient', () => {
  it('throws if no token source', () => {
    expect(() => new GraphClient()).toThrow(ClawCiamError);
  });

  it('issues GET with bearer header', async () => {
    const fetchImpl = mockFetch(({ url, method }) => {
      expect(url).toContain('/users/me');
      expect(method).toBe('GET');
      return new Response(JSON.stringify({ id: 'u1' }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const g = new GraphClient({ accessToken: 't', fetchImpl });
    const out = await g.get<{ id: string }>('/users/me');
    expect(out.id).toBe('u1');
  });

  it('returns null on 404 when nullOn404', async () => {
    const fetchImpl = mockFetch(() => new Response('', { status: 404 }));
    const g = new GraphClient({ accessToken: 't', fetchImpl });
    const out = await g.get('/applications/nope', { nullOn404: true });
    expect(out).toBeNull();
  });

  it('throws ClawCiamError on 403', async () => {
    const fetchImpl = mockFetch(() => new Response('{"error":"forbidden"}', { status: 403, headers: { 'content-type': 'application/json' } }));
    const g = new GraphClient({ accessToken: 't', fetchImpl });
    await expect(g.get('/applications')).rejects.toMatchObject({ code: 'graph_forbidden' });
  });

  it('retries on 429 then succeeds', async () => {
    let calls = 0;
    const fetchImpl = mockFetch(() => {
      calls++;
      if (calls < 2) return new Response('', { status: 429, headers: { 'retry-after': '0' } });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const g = new GraphClient({ accessToken: 't', fetchImpl, maxRetries: 3 });
    const out = await g.get<{ ok: boolean }>('/x');
    expect(out.ok).toBe(true);
    expect(calls).toBe(2);
  });

  it('uses beta URL when requested', async () => {
    const fetchImpl = mockFetch(({ url }) => {
      expect(url).toContain('graph.microsoft.com/beta');
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const g = new GraphClient({ accessToken: 't', fetchImpl });
    await g.get('/identity/identityProviders', { beta: true });
  });

  it('204 returns undefined', async () => {
    return new Response(null, { status: 204 });
    const g = new GraphClient({ accessToken: 't', fetchImpl });
    const out = await g.delete('/users/u1');
    expect(out).toBeUndefined();
  });
});
