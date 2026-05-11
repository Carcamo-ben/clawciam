import { describe, it, expect, vi, beforeEach } from 'vitest';
import { provisionTenant } from './provision.js';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

interface MockState { apps: Array<{ id: string; appId: string; displayName: string; spa?: { redirectUris?: string[] } }>; flows: Array<{ id: string; displayName: string }>; idps: Array<{ id: string; displayName: string; '@odata.type'?: string }>; flowIdps: Record<string, string[]> }

function makeMockGraph() {
  const state: MockState = { apps: [], flows: [], idps: [], flowIdps: {} };
  let idCounter = 1;
  const newId = () => `id-${idCounter++}`;
  const newAppId = () => `app-${idCounter++}-aaaa-bbbb-cccc-${String(idCounter).padStart(12, '0')}`;

  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input.toString();
    const url = decodeURIComponent(rawUrl);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;

    // /applications filter
    const filterMatch = /\/applications\?\$filter=displayName eq '([^']+)'/.exec(url);
    if (method === 'GET' && filterMatch) {
      const name = filterMatch[1]!.replace(/''/g, "'");
      const found = state.apps.filter((a) => a.displayName === name);
      return jsonRes({ value: found.map(({ id, appId, displayName }) => ({ id, appId, displayName })) });
    }

    // POST /applications
    if (method === 'POST' && rawUrl.endsWith('/applications')) {
      const app = { id: newId(), appId: newAppId(), displayName: body.displayName, spa: body.spa };
      state.apps.push(app);
      return jsonRes(app);
    }

    // PATCH /applications/<id>
    const patchMatch = /\/applications\/([^?]+)$/.exec(url.split('?')[0]!);
    if (method === 'PATCH' && patchMatch) {
      const app = state.apps.find((a) => a.id === patchMatch[1]);
      if (!app) return new Response('not found', { status: 404 });
      if (body.spa) app.spa = body.spa;
      return new Response(null, { status: 204 });
    }

    // GET /applications/<id>?$select=spa
    const getAppMatch = /\/applications\/([^?]+)\?\$select=spa/.exec(url);
    if (method === 'GET' && getAppMatch) {
      const app = state.apps.find((a) => a.id === getAppMatch[1]);
      if (!app) return new Response('not found', { status: 404 });
      return jsonRes({ spa: app.spa ?? { redirectUris: [] } });
    }

    // GET /applications(appId='...')
    const getByAppId = /\/applications\(appId='([^']+)'\)/.exec(url);
    if (method === 'GET' && getByAppId) {
      const app = state.apps.find((a) => a.appId === getByAppId[1]);
      if (!app) return new Response('', { status: 404 });
      return jsonRes(app);
    }

    // /identity/authenticationEventsFlows filter
    // authenticationEventsFlows filter (URL-encoded)
    if (method === 'GET' && url.includes('authenticationEventsFlows') && url.includes('$filter=displayName eq')) {
      const m = /displayName eq '([^']+)'/.exec(url);
      const found = state.flows.filter((f) => f.displayName === m?.[1]);
      return jsonRes({ value: found });
    }
    if (method === 'GET' && url.includes('/identity/authenticationEventsFlows?$filter=displayName eq')) {
      const m = /displayName eq '([^']+)'/.exec(url);
      const found = state.flows.filter((f) => f.displayName === m?.[1]);
      return jsonRes({ value: found });
    }
    if (method === 'POST' && rawUrl.endsWith('/identity/authenticationEventsFlows')) {
      const flow = { id: newId(), displayName: body.displayName };
      state.flows.push(flow);
      state.flowIdps[flow.id] = [];
      return jsonRes(flow);
    }
    if (method === 'POST' && /authenticationEventsFlows\/[^/]+\/.+conditions\/applications\/includeApplications/.test(url)) {
      return new Response(null, { status: 204 });
    }
    if (method === 'GET' && /authenticationEventsFlows\/[^/]+\/.+identityProviders$/.test(url)) {
      const flowId = url.split('/identity/authenticationEventsFlows/')[1]!.split('/')[0]!;
      const ids = state.flowIdps[flowId] ?? [];
      return jsonRes({ value: state.idps.filter((i) => ids.includes(i.id)) });
    }
    if (method === 'POST' && /authenticationEventsFlows\/[^/]+\/.+identityProviders\/\$ref/.test(url)) {
      const flowId = url.split('/identity/authenticationEventsFlows/')[1]!.split('/')[0]!;
      const ref = body['@odata.id'] as string;
      const id = ref.split('/').pop()!;
      state.flowIdps[flowId] = [...(state.flowIdps[flowId] ?? []), id];
      return new Response(null, { status: 204 });
    }

    // IdP CRUD
    if (method === 'GET' && rawUrl.endsWith('/identity/identityProviders')) {
      return jsonRes({ value: state.idps });
    }
    if (method === 'POST' && rawUrl.endsWith('/identity/identityProviders')) {
      const idp = { id: newId(), displayName: body.displayName, '@odata.type': body['@odata.type'] };
      state.idps.push(idp);
      return jsonRes(idp);
    }
    if (method === 'PATCH' && /\/identity\/identityProviders\/[^/]+$/.test(url)) {
      return new Response(null, { status: 204 });
    }

    return new Response(`unmocked: ${method} ${url}`, { status: 500 });
  }) as unknown as typeof fetch;

  return { fetchImpl, state };
}

function jsonRes(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
}

describe('provisionTenant', () => {
  let tmpDir: string;
  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cciam-prov-'));
  });

  it('rejects non-GUID tenantId', async () => {
    await expect(provisionTenant({
      retailerName: 'X', tenantId: 'nope', tenantDomain: 'x.ciamlogin.com',
      redirectUris: ['https://x/cb'],
      graph: { accessToken: 't' },
    })).rejects.toThrow(/GUID/);
  });

  it('provisions SPA + API + flow + IdP end-to-end', async () => {
    const { fetchImpl } = makeMockGraph();
    const stateFile = path.join(tmpDir, 'state.json');
    const configFile = path.join(tmpDir, 'config.json');

    const result = await provisionTenant({
      retailerName: 'Lulu Bridal',
      tenantId: '11111111-1111-1111-1111-111111111111',
      tenantDomain: 'lulu.ciamlogin.com',
      redirectUris: ['https://lulu.com/cb'],
      idps: [{ kind: 'google', clientId: 'g-cid', clientSecret: 'g-sec' }],
      graph: { accessToken: 't', fetchImpl },
      stateFile, configFile,
    });

    expect(result.config.spaClientId).toMatch(/^app-/);
    expect(result.config.apiClientId).toMatch(/^app-/);
    expect(result.config.idps).toContain('google');
    expect(result.config.authority).toBe('https://lulu.ciamlogin.com/11111111-1111-1111-1111-111111111111/v2.0');

    const persisted = JSON.parse(await fs.readFile(configFile, 'utf8'));
    expect(persisted.spaClientId).toBe(result.config.spaClientId);
  });

  it('is idempotent — second run does not duplicate apps', async () => {
    const mock = makeMockGraph();
    const stateFile = path.join(tmpDir, 'state.json');
    const args = {
      retailerName: 'Lulu', tenantId: '11111111-1111-1111-1111-111111111111',
      tenantDomain: 'lulu.ciamlogin.com', redirectUris: ['https://lulu.com/cb'],
      graph: { accessToken: 't', fetchImpl: mock.fetchImpl },
      stateFile, configFile: path.join(tmpDir, 'cfg.json'),
    };
    const r1 = await provisionTenant(args);
    const r2 = await provisionTenant(args);
    expect(r1.config.spaClientId).toBe(r2.config.spaClientId);
    expect(mock.state.apps.length).toBe(2); // SPA + API only
  });

  it('reports IdP failure as warning, does not abort', async () => {
    const mock = makeMockGraph();
    // Force IdP POST to 403
    const orig = mock.fetchImpl;
    const fetchImpl = vi.fn(async (i: any, init?: any) => {
      const url = typeof i === 'string' ? i : i.toString();
      if ((init?.method ?? 'GET') === 'POST' && (typeof i === 'string' ? i : i.toString()).endsWith('/identity/identityProviders')) {
        return new Response('{"error":"forbidden"}', { status: 403, headers: { 'content-type': 'application/json' } });
      }
      return orig(i, init);
    }) as unknown as typeof fetch;

    const result = await provisionTenant({
      retailerName: 'X', tenantId: '22222222-2222-2222-2222-222222222222',
      tenantDomain: 'x.ciamlogin.com', redirectUris: ['https://x/cb'],
      idps: [{ kind: 'google', clientId: 'g', clientSecret: 's' }],
      graph: { accessToken: 't', fetchImpl },
      stateFile: path.join(tmpDir, 'state.json'),
      configFile: path.join(tmpDir, 'cfg.json'),
    });
    expect(result.warnings.some((w) => w.includes('google'))).toBe(true);
    expect(result.config.idps).not.toContain('google');
  });
});
