# 🦞 clawciam

**Microsoft Entra External ID (CIAM), white-labeled and shipped in 10 minutes.** Stand up a fully-branded, multi-IdP customer auth tenant for a new retailer with one command. Validate tokens from N retailer tenants with one middleware call.

[![CI](https://github.com/Carcamo-ben/clawciam/actions/workflows/ci.yml/badge.svg)](https://github.com/Carcamo-ben/clawciam/actions)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## Why

If you've ever:

- Spent two days getting CIAM custom domains to stop redirecting through workforce STS,
- Hand-typed Apple's `.p8` private key into the External ID portal, twice, because you forgot the team ID,
- Wired MSAL into a SPA and shipped 90 KB of auth library to render two buttons,
- Forgotten to whitelist `frame-src` in your CSP _again_,

…you know. `clawciam` is the abstraction we wish existed.

Same DX bar as [`clawauth`](https://github.com/Carcamo-ben/clawauth), but covering everything CIAM gives you that going Google-direct doesn't: multi-IdP federation (Google/Apple/Meta/TikTok/SAML/OIDC), branded sign-in, MFA, audit log, multi-tenant token validation, B2B invites.

## When to use clawciam vs clawauth

| You want… | Use |
|---|---|
| Zero Microsoft, just Google sign-in, your own JWTs | **clawauth** |
| Per-tenant branding, multi-IdP, MFA, MSFT eats compliance cost | **clawciam** |
| White-label SaaS where each customer brings their own user database | **clawciam** |

## Quickstart (10 minutes for a new retailer)

```bash
# 1) install
npm install @clawciam/provisioner @clawciam/idp-cli

# 2) get a Graph token (one-time, locally)
export CLAWCIAM_GRAPH_TOKEN=$(az account get-access-token --resource https://graph.microsoft.com --query accessToken -o tsv)

# 3) provision (idempotent — safe to re-run)
npx clawciam-provisioner init \
  --retailer "Lulu Bridal" \
  --tenant-id <CIAM_TENANT_GUID> \
  --tenant-domain lulubridal.ciamlogin.com \
  --redirect-uri https://lulubridal.com/auth/callback \
  --redirect-uri http://localhost:8001/auth/callback \
  --idp google:GOOGLE_CLIENT_ID:GOOGLE_CLIENT_SECRET

# Writes ./clawciam.config.json

# 4) drop in the SPA (3 lines)
```

```html
<script type="module">
  import '@clawciam/client/web-component';
</script>
<clawciam-signin config-url="/clawciam.config.json"></clawciam-signin>
```

```ts
// 5) validate tokens server-side (1 line)
import { createValidator } from '@clawciam/server';
import { mountExpress } from '@clawciam/server/express';

const validator = createValidator({
  acceptedTenants: [
    { tenantId: 'aaaaaaaa-...', audience: 'spa-client-id', retailerId: 'lulu' },
    { tenantId: 'bbbbbbbb-...', audience: 'spa-client-id', retailerId: 'iris' },
  ],
});
app.use(mountExpress(validator));
// req.user = { sub, email, name, tenantId, retailerId, claims }
```

That's it.

## Packages

| Package | Purpose | Lines you write |
|---|---|---|
| [`@clawciam/provisioner`](packages/provisioner) | Idempotent CIAM tenant configuration via Graph API | 1 CLI command |
| [`@clawciam/server`](packages/server) | Multi-tenant token validator (Express, Fastify, Azure Functions) | 1 line |
| [`@clawciam/client`](packages/client) | Browser SDK + `<clawciam-signin>` web component (zero MSAL leakage) | 3 lines + 1 tag |
| [`@clawciam/idp-cli`](packages/idp-cli) | Add/remove IdPs (Google/Apple/Meta/TikTok/SAML/OIDC) without portal clicks | 1 command |
| [`@clawciam/branding`](packages/branding) | Push tenant branding (logo, BG, colors) via Graph | 1 call |

All share `@clawciam/core` (internal): Graph client, types, errors, secret redactor, state checkpointing.

## Comparison vs raw MSAL + CIAM

| Step | Raw MSAL+CIAM | clawciam |
|---|---|---|
| Register SPA + API apps | Portal: ~25 min | provisioner: included |
| Configure user flow + attach SPA | Portal: ~10 min | provisioner: included |
| Add Google IdP | Portal: ~15 min | `clawciam idp add google ...` |
| Add Apple IdP | Portal: ~30 min, .p8 dance | `clawciam idp add apple --private-key-path ...` |
| Push branding | Portal: ~20 min | `clawciam branding push` (or provisioner) |
| Wire SPA | MSAL config + UI + popup/redirect dance (~80 LOC) | 1 web component tag |
| Wire API | jwt-decode + jwks-rsa + manual issuer (~50 LOC) | 1 line |
| Multi-tenant validation | Hand-rolled (~200 LOC) | `acceptedTenants: [...]` |
| **Total time** | **2–3 days for an MSAL veteran** | **<10 minutes** |

## Onboarding a new retailer

See [`docs/ONBOARDING.md`](docs/ONBOARDING.md) for the full runbook (15 steps, ~10 min for someone who already has Azure CLI).

## Security

See [`SECURITY.md`](SECURITY.md): threat model, GDPR `deleteUser` cascade, audit log schema, npm-audit CI gate.

## Status

v0.1 — API shape settling. v1.0 will land once two real retailers are live on it. Expect minor breaking changes until then.

## License

MIT. © 2026 Ben Carcamo.
