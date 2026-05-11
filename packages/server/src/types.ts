import type { AcceptedTenant } from '@clawciam/core';
import type { JSONWebKeySet } from 'jose';

export interface ValidatorOptions {
  acceptedTenants: AcceptedTenant[];
  /** override JWKS URI per tenant (defaults to ciamlogin.com discovery) */
  jwksUriFor?: (tenant: AcceptedTenant) => string;
  /** Provide a pre-fetched JWKS for a tenant — bypass remote fetch. Useful for tests + offline. */
  localJwksFor?: (tenant: AcceptedTenant) => JSONWebKeySet | undefined;
  /** override expected issuer per tenant (defaults to https://{tenantDomain}/{tenantId}/v2.0) */
  issuerFor?: (tenant: AcceptedTenant) => string;
  /** ms to cache JWKS (default 1h) */
  cacheJwksMs?: number;
  /** allowed clock skew in seconds (default 60) */
  clockToleranceSeconds?: number;
  /** dynamic tenant reload (rerun every N ms) */
  reloadTenants?: () => Promise<AcceptedTenant[]>;
  reloadTenantsMs?: number;
  /** override fetch (test injection — used internally by jose key-store) */
  fetchImpl?: typeof fetch;
}

export interface ClawCiamUser {
  /** subject claim */
  sub: string;
  email?: string;
  name?: string;
  /** which tenant issued the token */
  tenantId: string;
  /** opaque retailer label propagated from accepted-tenants config */
  retailerId?: string;
  /** raw verified claims */
  claims: Record<string, unknown>;
}

export interface VerifyResult {
  ok: true;
  user: ClawCiamUser;
}
export interface VerifyError {
  ok: false;
  code: 'invalid_token' | 'invalid_issuer' | 'invalid_audience' | 'unknown_tenant';
  message: string;
}

export type VerifyOutcome = VerifyResult | VerifyError;
