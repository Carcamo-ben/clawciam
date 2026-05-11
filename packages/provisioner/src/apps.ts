/**
 * App registration management. Idempotent.
 *
 * We register two apps per tenant:
 *  - SPA (public client, no secret, redirect URIs)
 *  - API (resource server, exposes user.read scope by default)
 *
 * Graph endpoint: /applications
 */
import type { GraphClient } from '@clawciam/core';

export interface AppRegistration {
  id: string;            // Graph object id
  appId: string;         // client_id (GUID)
  displayName: string;
}

export interface SpaAppOptions {
  displayName: string;
  redirectUris: string[];
}

export interface ApiAppOptions {
  displayName: string;
  /** identifier-uri suffix; full uri becomes `api://<appId>` if omitted */
  identifierUri?: string;
  /** scopes to expose, default ['user.read'] */
  scopes?: string[];
}

export async function ensureSpaApp(graph: GraphClient, opts: SpaAppOptions): Promise<AppRegistration> {
  const existing = await findAppByName(graph, opts.displayName);
  if (existing) {
    await graph.patch(`/applications/${existing.id}`, {
      spa: { redirectUris: dedupe(opts.redirectUris) },
      web: { redirectUris: [] },
    });
    return existing;
  }
  const created = await graph.post<{ id: string; appId: string; displayName: string }>('/applications', {
    displayName: opts.displayName,
    signInAudience: 'AzureADMyOrg', // External ID treats this as "my tenant only" — correct for CIAM
    spa: { redirectUris: dedupe(opts.redirectUris) },
  });
  return { id: created.id, appId: created.appId, displayName: created.displayName };
}

export async function ensureApiApp(graph: GraphClient, opts: ApiAppOptions): Promise<AppRegistration> {
  const existing = await findAppByName(graph, opts.displayName);
  let app: AppRegistration;
  if (existing) {
    app = existing;
  } else {
    const created = await graph.post<{ id: string; appId: string; displayName: string }>('/applications', {
      displayName: opts.displayName,
      signInAudience: 'AzureADMyOrg',
    });
    app = { id: created.id, appId: created.appId, displayName: created.displayName };
  }

  const identifierUri = opts.identifierUri ?? `api://${app.appId}`;
  const scopes = (opts.scopes ?? ['user.read']).map((s) => ({
    adminConsentDescription: `Allow access to ${s}`,
    adminConsentDisplayName: s,
    id: deterministicGuid(`${app.appId}:${s}`),
    isEnabled: true,
    type: 'User',
    userConsentDescription: `Allow access to ${s}`,
    userConsentDisplayName: s,
    value: s,
  }));

  await graph.patch(`/applications/${app.id}`, {
    identifierUris: [identifierUri],
    api: {
      requestedAccessTokenVersion: 2,
      oauth2PermissionScopes: scopes,
    },
  });

  return app;
}

export async function addRedirectUris(graph: GraphClient, appObjectId: string, urisToAdd: string[]): Promise<string[]> {
  const current = await graph.get<{ spa?: { redirectUris?: string[] } }>(`/applications/${appObjectId}?$select=spa`);
  const merged = dedupe([...(current.spa?.redirectUris ?? []), ...urisToAdd]);
  await graph.patch(`/applications/${appObjectId}`, { spa: { redirectUris: merged } });
  return merged;
}

async function findAppByName(graph: GraphClient, displayName: string): Promise<AppRegistration | null> {
  const escaped = displayName.replace(/'/g, "''");
  const res = await graph.get<{ value: Array<{ id: string; appId: string; displayName: string }> }>(
    `/applications?$filter=displayName eq '${escaped}'&$select=id,appId,displayName`,
  );
  const first = res.value?.[0];
  return first ? { id: first.id, appId: first.appId, displayName: first.displayName } : null;
}

function dedupe(arr: string[]): string[] { return [...new Set(arr)]; }

/** Stable v5-ish GUID derived from a string. Used for permission scope IDs (must stay stable across runs). */
export function deterministicGuid(seed: string): string {
  // FNV-1a-ish hash → 32 hex chars by repeating, then format as GUID. Stable, not crypto.
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let i = 0; i < seed.length; i++) {
    h ^= BigInt(seed.charCodeAt(i));
    h = (h * prime) & 0xffffffffffffffffn;
  }
  const a = h.toString(16).padStart(16, '0');
  const b = (h ^ (h >> 32n)).toString(16).padStart(16, '0');
  const hex = (a + b).slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
