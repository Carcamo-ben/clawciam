import { describe, it, expect, beforeAll } from 'vitest';
import { generateKeyPair, exportJWK, SignJWT, type KeyLike } from 'jose';
import { createValidator } from './validator.js';

interface TestEnv {
  tenantId: string;
  audience: string;
  privateKey: KeyLike;
  publicJwk: Record<string, unknown>;
  kid: string;
}

async function makeEnv(tenantId = '00000000-0000-0000-0000-000000000001', audience = 'spa-client-id'): Promise<TestEnv> {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  const kid = `kid-${tenantId}`;
  jwk.kid = kid;
  jwk.alg = 'RS256';
  jwk.use = 'sig';
  return { tenantId, audience, privateKey, publicJwk: jwk, kid };
}

function jwksFor(envs: TestEnv[]) {
  return JSON.stringify({ keys: envs.map((e) => e.publicJwk) });
}

function fakeFetchFor(envs: TestEnv[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    const tid = envs.find((e) => url.includes(e.tenantId))?.tenantId;
    if (tid && url.includes('/discovery/v2.0/keys')) {
      return new Response(jwksFor(envs.filter((e) => e.tenantId === tid)), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

async function mintToken(env: TestEnv, claims: Record<string, unknown> = {}, opts: { audience?: string; issuer?: string; expiresIn?: string } = {}): Promise<string> {
  const issuer = opts.issuer ?? `https://${env.tenantId}.ciamlogin.com/${env.tenantId}/v2.0`;
  const audience = opts.audience ?? env.audience;
  return new SignJWT({ tid: env.tenantId, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: env.kid })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(String(claims.sub ?? 'sub-1'))
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '5m')
    .sign(env.privateKey);
}

describe('createValidator', () => {
  let env: TestEnv;
  let env2: TestEnv;

  beforeAll(async () => {
    env  = await makeEnv('11111111-1111-1111-1111-111111111111', 'spa-1');
    env2 = await makeEnv('22222222-2222-2222-2222-222222222222', 'spa-2');
    // Patch global fetch so jose's createRemoteJWKSet can resolve. (jose uses globalThis.fetch in Node 20+.)
    (globalThis as unknown as { fetch: typeof fetch }).fetch = fakeFetchFor([env, env2]);
  });

  it('throws if no accepted tenants', () => {
    expect(() => createValidator({ acceptedTenants: [] })).toThrow();
  });

  it('verifies a valid token from tenant 1', async () => {
    const v = createValidator({
      acceptedTenants: [
        { tenantId: env.tenantId,  audience: env.audience,  retailerId: 'r1' },
        { tenantId: env2.tenantId, audience: env2.audience, retailerId: 'r2' },
      ],
      localJwksFor: (t) => {
        const e = [env, env2].find((x) => x.tenantId === t.tenantId);
        return e ? { keys: [e.publicJwk] as never } : undefined;
      },
    });
    const t = await mintToken(env, { sub: 'alice', email: 'a@x.com', name: 'Alice' });
    const out = await v.verify(t);
    if (!out.ok) console.error('verify failed:', out);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.user.sub).toBe('alice');
      expect(out.user.tenantId).toBe(env.tenantId);
      expect(out.user.retailerId).toBe('r1');
    }
    v.close();
  });

  it('rejects token from unknown tenant', async () => {
    const stranger = await makeEnv('99999999-9999-9999-9999-999999999999', 'spa-x');
    const v = createValidator({
      acceptedTenants: [{ tenantId: env.tenantId, audience: env.audience }],
      localJwksFor: () => ({ keys: [env.publicJwk] as never }),
    });
    const t = await mintToken(stranger);
    const out = await v.verify(t);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe('unknown_tenant');
    v.close();
  });

  it('rejects wrong audience', async () => {
    const v = createValidator({
      acceptedTenants: [{ tenantId: env.tenantId, audience: env.audience }],
      localJwksFor: () => ({ keys: [env.publicJwk] as never }),
    });
    const t = await mintToken(env, { sub: 'alice' }, { audience: 'wrong-audience' });
    const out = await v.verify(t);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe('invalid_audience');
    v.close();
  });

  it('accepts api://<clientId> audience too', async () => {
    const v = createValidator({
      acceptedTenants: [{ tenantId: env.tenantId, audience: env.audience }],
      localJwksFor: () => ({ keys: [env.publicJwk] as never }),
    });
    const t = await mintToken(env, { sub: 'alice' }, { audience: `api://${env.audience}` });
    const out = await v.verify(t);
    expect(out.ok).toBe(true);
    v.close();
  });

  it('rejects expired token', async () => {
    const v = createValidator({
      acceptedTenants: [{ tenantId: env.tenantId, audience: env.audience }],
      localJwksFor: () => ({ keys: [env.publicJwk] as never }),
      clockToleranceSeconds: 0,
    });
    // Mint with explicit past exp.
    const past = Math.floor(Date.now() / 1000) - 120;
    const t = await new SignJWT({ tid: env.tenantId, sub: 'alice' })
      .setProtectedHeader({ alg: 'RS256', kid: env.kid })
      .setIssuer(`https://${env.tenantId}.ciamlogin.com/${env.tenantId}/v2.0`)
      .setAudience(env.audience)
      .setSubject('alice')
      .setIssuedAt(past - 60)
      .setExpirationTime(past)
      .sign(env.privateKey);
    const out = await v.verify(t);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe('invalid_token');
    v.close();
  });

  it('rejects malformed token', async () => {
    const v = createValidator({
      acceptedTenants: [{ tenantId: env.tenantId, audience: env.audience }],
      localJwksFor: () => ({ keys: [env.publicJwk] as never }),
    });
    const out = await v.verify('not-a-jwt');
    expect(out.ok).toBe(false);
    v.close();
  });

  it('verifyHeader strips Bearer prefix', async () => {
    const v = createValidator({
      acceptedTenants: [{ tenantId: env.tenantId, audience: env.audience }],
      localJwksFor: () => ({ keys: [env.publicJwk] as never }),
    });
    const t = await mintToken(env, { sub: 'alice' });
    const out = await v.verifyHeader(`Bearer ${t}`);
    expect(out.ok).toBe(true);
    const bad = await v.verifyHeader('NotBearer xxx');
    expect(bad.ok).toBe(false);
    const missing = await v.verifyHeader(undefined);
    expect(missing.ok).toBe(false);
    v.close();
  });

  it('reload picks up new tenants', async () => {
    let pool = [{ tenantId: env.tenantId, audience: env.audience }];
    const v = createValidator({
      acceptedTenants: pool,
      reloadTenants: async () => pool,
    });
    expect(v.tenantIds()).toContain(env.tenantId);
    pool = [...pool, { tenantId: env2.tenantId, audience: env2.audience }];
    await v.reload();
    expect(v.tenantIds()).toContain(env2.tenantId);
    v.close();
  });
});
