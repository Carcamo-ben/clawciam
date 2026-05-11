import { createRemoteJWKSet, createLocalJWKSet, jwtVerify, decodeProtectedHeader, type JWTPayload, type JWTVerifyGetKey, type JSONWebKeySet } from 'jose';
import type { AcceptedTenant } from '@clawciam/core';
import type { ValidatorOptions, VerifyOutcome, ClawCiamUser } from './types.js';

interface TenantEntry {
  tenant: AcceptedTenant;
  issuer: string;
  jwksUri: string;
  jwksGet: JWTVerifyGetKey;
  jwksLoadedAt: number;
}

const DEFAULT_JWKS_TTL = 3_600_000;
const DEFAULT_CLOCK_SKEW = 60;

export interface Validator {
  /** Verify a raw JWT (no Bearer prefix). Returns outcome — never throws on validation failure. */
  verify(token: string): Promise<VerifyOutcome>;
  /** Pull the bearer token out of an Authorization header and verify. */
  verifyHeader(authHeader: string | undefined): Promise<VerifyOutcome>;
  /** Reload tenants now (no-op if no `reloadTenants` provided). */
  reload(): Promise<void>;
  /** Snapshot of currently-accepted tenant IDs. */
  tenantIds(): string[];
  /** Stop background reload timer. */
  close(): void;
}

export function createValidator(options: ValidatorOptions): Validator {
  if (!options.acceptedTenants?.length) {
    throw new Error('createValidator: acceptedTenants must be non-empty');
  }
  const cacheTtl = options.cacheJwksMs ?? DEFAULT_JWKS_TTL;
  const clockSkew = options.clockToleranceSeconds ?? DEFAULT_CLOCK_SKEW;

  const tenants = new Map<string, TenantEntry>();
  for (const t of options.acceptedTenants) tenants.set(t.tenantId, makeEntry(t, options));

  let reloadTimer: ReturnType<typeof setInterval> | null = null;
  if (options.reloadTenants && options.reloadTenantsMs && options.reloadTenantsMs > 0) {
    reloadTimer = setInterval(() => { void reload(); }, options.reloadTenantsMs);
    // Don't pin the event loop in serverless / scripts.
    if (typeof reloadTimer.unref === 'function') reloadTimer.unref();
  }

  async function reload(): Promise<void> {
    if (!options.reloadTenants) return;
    const next = await options.reloadTenants();
    const seen = new Set<string>();
    for (const t of next) {
      seen.add(t.tenantId);
      if (!tenants.has(t.tenantId)) tenants.set(t.tenantId, makeEntry(t, options));
    }
    for (const id of [...tenants.keys()]) {
      if (!seen.has(id)) tenants.delete(id);
    }
  }

  async function verify(token: string): Promise<VerifyOutcome> {
    if (!token || typeof token !== 'string') {
      return { ok: false, code: 'invalid_token', message: 'no token provided' };
    }

    let header;
    try { header = decodeProtectedHeader(token); } catch {
      return { ok: false, code: 'invalid_token', message: 'malformed token header' };
    }
    if (header.alg !== 'RS256') {
      return { ok: false, code: 'invalid_token', message: `disallowed alg: ${header.alg}` };
    }

    // Decode payload (without verifying) to find issuer / tenant.
    let unsafePayload: JWTPayload;
    try {
      const [, payloadB64] = token.split('.');
      if (!payloadB64) throw new Error('no payload segment');
      unsafePayload = JSON.parse(b64urlDecode(payloadB64)) as JWTPayload;
    } catch {
      return { ok: false, code: 'invalid_token', message: 'malformed token payload' };
    }

    const tid = (unsafePayload.tid as string | undefined) ?? extractTidFromIssuer(unsafePayload.iss as string | undefined);
    if (!tid) return { ok: false, code: 'invalid_issuer', message: 'token missing tenant id' };

    const entry = tenants.get(tid);
    if (!entry) return { ok: false, code: 'unknown_tenant', message: `tenant ${tid} not in accepted list` };

    // Refresh JWKS-getter if cache TTL elapsed (createRemoteJWKSet caches internally,
    // but we periodically rebuild to pick up rotated keys cleanly).
    if (Date.now() - entry.jwksLoadedAt > cacheTtl) {
      const fresh = makeEntry(entry.tenant, options);
      tenants.set(tid, fresh);
    }
    const live = tenants.get(tid)!;

    try {
      const { payload } = await jwtVerify(token, live.jwksGet, {
        issuer: live.issuer,
        audience: acceptableAudiences(live.tenant),
        clockTolerance: clockSkew,
      });

      const user: ClawCiamUser = {
        sub: String(payload.sub ?? ''),
        email: typeof payload.email === 'string' ? payload.email : undefined,
        name: typeof payload.name === 'string' ? payload.name : undefined,
        tenantId: tid,
        retailerId: live.tenant.retailerId,
        claims: payload as Record<string, unknown>,
      };
      return { ok: true, user };
    } catch (err) {
      const msg = (err as Error).message ?? 'verify failed';
      // jose errors include codes like "ERR_JWT_CLAIM_VALIDATION_FAILED" — map best-effort.
      const code = (err as { code?: string }).code ?? '';
      if (/audience|\baud\b|JWTClaimValidationFailed.*aud/i.test(msg) || code === 'ERR_JWT_CLAIM_VALIDATION_FAILED' && /aud/i.test(msg)) {
        return { ok: false, code: 'invalid_audience', message: msg };
      }
      if (/issuer|\biss\b/i.test(msg)) return { ok: false, code: 'invalid_issuer', message: msg };
      return { ok: false, code: 'invalid_token', message: msg };
    }
  }

  async function verifyHeader(h: string | undefined): Promise<VerifyOutcome> {
    if (!h) return { ok: false, code: 'invalid_token', message: 'missing Authorization header' };
    const m = /^Bearer\s+(.+)$/i.exec(h.trim());
    if (!m) return { ok: false, code: 'invalid_token', message: 'Authorization header must be "Bearer <token>"' };
    return verify(m[1]!);
  }

  return {
    verify,
    verifyHeader,
    reload,
    tenantIds: () => [...tenants.keys()],
    close: () => { if (reloadTimer) clearInterval(reloadTimer); },
  };
}

function makeEntry(tenant: AcceptedTenant, opts: ValidatorOptions): TenantEntry {
  const issuer = opts.issuerFor?.(tenant) ?? defaultIssuer(tenant);
  const jwksUri = opts.jwksUriFor?.(tenant) ?? defaultJwksUri(tenant);
  const localKeyset = opts.localJwksFor?.(tenant);
  const jwksGet = localKeyset
    ? createLocalJWKSet(localKeyset)
    : createRemoteJWKSet(new URL(jwksUri), {
        cacheMaxAge: opts.cacheJwksMs ?? DEFAULT_JWKS_TTL,
        timeoutDuration: 5_000,
      });
  return { tenant, issuer, jwksUri, jwksGet, jwksLoadedAt: Date.now() };
}

function defaultIssuer(t: AcceptedTenant): string {
  // CIAM v2 issuer: https://{tenantId}.ciamlogin.com/{tenantId}/v2.0
  return `https://${t.tenantId}.ciamlogin.com/${t.tenantId}/v2.0`;
}
function defaultJwksUri(t: AcceptedTenant): string {
  return `https://${t.tenantId}.ciamlogin.com/${t.tenantId}/discovery/v2.0/keys`;
}
function acceptableAudiences(t: AcceptedTenant): string[] {
  // Tokens may carry either the bare client-id audience OR `api://<client-id>` style.
  return [t.audience, `api://${t.audience}`];
}
function extractTidFromIssuer(iss: string | undefined): string | undefined {
  if (!iss) return undefined;
  const m = /\/([0-9a-f-]{36})\//i.exec(iss);
  return m?.[1];
}
function b64urlDecode(s: string): string {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const base64 = (s + pad).replace(/-/g, '+').replace(/_/g, '/');
  if (typeof Buffer !== 'undefined') return Buffer.from(base64, 'base64').toString('utf8');
  return atob(base64);
}
