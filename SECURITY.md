# Security & Compliance

`clawciam` wraps Microsoft Entra External ID. We delegate identity storage, password hashing, and the bulk of compliance attestations to Microsoft. Our threat surface is the wrapper itself: the provisioner's Graph calls, the server-side token validator, and the browser SDK.

## Threat model

| Threat | Mitigation |
|---|---|
| **Token forgery** | Server validator: `RS256` only (rejects `none`, `HS*`). JWKS pinned by `kid`. Issuer + audience required. |
| **Cross-tenant token mixing** in multi-tenant deployments | We track `(tenantId, audience)` pairs. Tokens MUST come from the tenant whose audience matches; we never accept any-tenant any-audience. The unverified `tid` is used only to look up the right keyset; verification then proves it. |
| **Wrong-issuer token** | `jwtVerify` rejects on issuer mismatch. Issuer is `https://{tenantId}.ciamlogin.com/{tenantId}/v2.0` by default; override per-tenant if using custom domain. |
| **Replay after logout** | Stateless JWTs remain valid until `exp`. Clients should keep TTLs short (15–60 min) and rely on refresh-flow for long sessions. CIAM's MSAL caches handle silent renewal. |
| **Secret exfiltration via logs** | All Graph requests/responses pass through the redactor (`@clawciam/core`). Field names matching `/token|secret|key|password|cert|authorization|bearer/i` are replaced with `[REDACTED]`. JWTs in free-form strings are caught with a regex and replaced with `[REDACTED_JWT]`. Tested. |
| **Provisioner state corruption mid-run** | Each provisioning step writes `clawciam.state.json`. Re-running is idempotent — completed steps are skipped; failed steps are retried; partial state is recoverable. |
| **Excessive Graph permissions in retailer's own deploys** | Provisioner asks only for what it needs. Document the minimum set (see below). |
| **MSAL bundle bloat / fingerprinting** | `@clawciam/client` lazy-imports `@azure/msal-browser` only on first sign-in call, so initial bundle stays small. |

## Required Microsoft Graph scopes

For a fully-automated retailer onboarding:

- `Application.ReadWrite.All`        — register SPA + API apps
- `IdentityProvider.ReadWrite.All`   — add Google/Apple/Meta/TikTok/SAML/OIDC
- `IdentityUserFlow.ReadWrite.All`   — create / attach user flows
- `Organization.ReadWrite.All`       — push tenant branding (optional)

`clawciam doctor` will surface missing scopes with the exact remediation.

## GDPR `deleteUser` cascade

`clawciam` does NOT itself store user PII (we just validate tokens). When a user requests deletion:

1. Call Microsoft Graph `DELETE /users/{id}` to remove from CIAM.
2. Cascade-delete the user's app data in your own database (Cosmos partition by `sub`, etc.).
3. Log the deletion to your audit trail (Microsoft logs the CIAM-side delete).

A helper is exposed:

```ts
await validator.deleteUser({ tenantId, sub });  // server-side, requires Graph token w/ User.ReadWrite.All
```

Documenting the cascade in your retailer's onboarding contract is the retailer's responsibility — `clawciam` enforces the CIAM-side delete only.

## Audit log schema

When you wire `onLog` on the GraphClient:

```ts
{
  at: '2026-05-11T03:00:00.000Z',  // ISO timestamp
  method: 'POST',                  // HTTP method
  path: '/identity/identityProviders',
  status: 201,
  ms: 412,                          // request duration
  retry?: 1,                        // retry attempt index, if any
  error?: 'Graph POST ... -> 403…' // first 500 chars of error body, redacted
}
```

All fields pass through `redact()` before delivery. Pipe these to App Insights / Datadog / your SIEM.

## CI gates

- `npm audit --audit-level=high` is enforced on every PR.
- `vitest run` with coverage thresholds (80% on `core`, `server`, `provisioner`).
- TypeScript strict mode; no implicit `any`; `noUncheckedIndexedAccess` on.

## Disclosure

Found something? Email security@<your-domain> or open a private security advisory on GitHub. We aim for 7-day initial response.

## What clawciam does NOT do

- Store user passwords or PII (Microsoft does).
- Issue its own access tokens (CIAM does).
- Run an STS / IdP (Microsoft does).
- Vouch for your retailers' SOC2 / GDPR posture (Microsoft does, for the CIAM-side; the retailer is responsible for their app data).
