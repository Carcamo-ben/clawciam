# clawciam — Design

> **One-line:** A developer-friendly wrapper around Microsoft Entra External ID (CIAM) so a single command can stand up a fully-branded, multi-IdP customer auth tenant for a new retailer in under 10 minutes — no portal clicks.

## Why this exists

The Aisle App is being white-labeled to multiple wedding-dress retailers. Each retailer wants:

- Their own brand on sign-in (logo, colors, custom domain)
- Their own user database (compliance / data residency)
- Optional SAML B2B for enterprise / boutique chains
- Multi-IdP (Google, Apple, Meta, TikTok, generic OIDC, SAML)
- MFA, audit logs, conditional access (sales bullets)
- Microsoft eats the SOC2/GDPR/ISO27001 compliance cost

CIAM gives all that. But integrating raw CIAM costs weeks: MSAL bloat, custom-domain saga (broken for days at a time, see `MEMORY.md`), portal-only IdP setup, hand-written CSP entries, Graph API guess-work.

`clawciam` is the abstraction we wish existed. Same DX bar as `clawauth` (which bypasses CIAM entirely with Google-direct), but covering everything CIAM gives you that Google-direct doesn't.

## Design constraints

1. **Zero portal clicks.** Anything that requires the Azure portal is a bug. If Graph doesn't expose it, `clawciam doctor` reports the gap and provides a manual checklist.
2. **Idempotent.** Re-running provisioning must update, not error.
3. **Multi-tenant aware on the API side.** The Aisle Platform validates tokens from N retailer tenants with one middleware call.
4. **Zero MSAL leakage in the client public API.** If a consumer ever has to `import '@azure/msal-browser'`, that's a regression.
5. **TypeScript everywhere.** Strict mode. Public types exported.
6. **Real tests.** Vitest. 80%+ coverage on `server` + `provisioner`. Mock Graph API.
7. **Compliance-proof.** SECURITY.md threat model, GDPR `deleteUser` cascade, audit-log schema, npm-audit CI gate.

## Out of scope

- Workforce Entra ID. **Pure CIAM (External ID for customers).**
- Replacing `clawauth`. Different product, different audience. `clawauth` is for shops who want zero Microsoft. `clawciam` is for shops who want CIAM done right.
- Hosting your own STS / IdP. We wrap Microsoft's.
- Mobile native SDKs (Swift/Kotlin) — v2.

## Package layout

| Package | Purpose | Lines a retailer writes |
|---|---|---|
| `@clawciam/provisioner` | Stand up + maintain a CIAM tenant via Graph API. Idempotent. | `provisionTenant({...})` — 1 call |
| `@clawciam/server` | Token validator middleware. Multi-tenant aware. Express + Fastify + Azure Functions adapters. | `mountClawCiam({ acceptedTenants: [...] })` — 1 line |
| `@clawciam/client` | Browser SDK. Wraps MSAL but hides it. `<clawciam-signin>` web component. | 3 lines + 1 tag |
| `@clawciam/idp-cli` | Add/remove IdPs (Google/Apple/Meta/TikTok/SAML/OIDC) without portal clicks. Wraps Graph. | `clawciam idp add google --client-id ... --client-secret ...` |
| `@clawciam/branding` | Push custom branding (logo, BG, colors, custom CSS) via Graph. | `await pushBranding({...})` |

All five share `@clawciam/core` (types, Graph client, errors, telemetry redactor) — internal-only, not separately published.

## Provisioning flow (the main DX win)

```bash
$ npx @clawciam/provisioner init --retailer "Lulu Bridal"
✓ az login (device code) — please complete: https://...
✓ Created CIAM tenant: lulubridal.ciamlogin.com
✓ Registered SPA app: lulubridal-spa (client_id: 9280...)
✓ Registered API app: lulubridal-api (client_id: 5440...)
✓ Created user flow: SignUpOrSignIn-v2
✓ Enabled Google IdP (using provided client id/secret)
✓ Pushed branding: logo, primary color, BG
✓ Wrote clawciam.config.json

🎉 Done in 4m 28s. Drop <clawciam-signin> in your app, paste the config, deploy.
```

The retailer gets back:

```jsonc
// clawciam.config.json
{
  "tenantId": "b5fe68a5-...",
  "tenantDomain": "lulubridal.ciamlogin.com",
  "spaClientId": "9280830c-...",
  "apiClientId": "5440efba-...",
  "authority": "https://lulubridal.ciamlogin.com/b5fe68a5-.../v2.0",
  "userFlow": "SignUpOrSignIn-v2",
  "redirectUris": ["https://lulubridal.com/auth/callback"],
  "idps": ["google"],
  "scopes": ["openid", "profile", "email", "api://lulubridal-api/user.read"]
}
```

That JSON is the only thing the SPA + API need to wire up.

## API shapes (sketch)

### `@clawciam/provisioner`

```ts
import { provisionTenant, updateTenant, addRedirectUri } from '@clawciam/provisioner';

const result = await provisionTenant({
  retailerName: 'Lulu Bridal',
  brand: { primaryColor: '#c79a4b', logoPath: './logo.svg', backgroundPath: './bg.jpg' },
  redirectUris: ['https://lulubridal.com/auth/callback', 'http://localhost:8001/auth/callback'],
  idps: [
    { kind: 'google', clientId: '...', clientSecret: '...' },
  ],
  azure: { subscriptionId: '...', location: 'eastus2', resourceGroup: 'lulu-auth' },
  // optional:
  customDomain: 'login.lulubridal.com',
});
// result: { config: ClawCiamConfig, warnings: string[], doctorReport: ... }
```

### `@clawciam/server`

```ts
import { createValidator } from '@clawciam/server';
import { mountExpress } from '@clawciam/server/express';

const validator = createValidator({
  acceptedTenants: [
    { tenantId: 'b5fe68a5-...', audience: '9280...' },
    { tenantId: 'aaaaaaaa-...', audience: '9281...' },
  ],
  cacheJwksMs: 3600_000,
});

app.use(mountExpress(validator));
// req.user = { sub, email, name, tenantId, claims }
```

### `@clawciam/client`

```html
<clawciam-signin
  config-url="/clawciam.config.json"
  on-signin="window.handleAuth"
></clawciam-signin>

<script type="module">
  import { createClawCiamClient } from '@clawciam/client';
  const auth = await createClawCiamClient({ configUrl: '/clawciam.config.json' });
  await auth.signIn();
  const token = await auth.getAccessToken();
  auth.onAuthChange((user) => console.log('user:', user));
</script>
```

No `import '@azure/msal-browser'` anywhere. That's the bar.

### `@clawciam/idp-cli`

```bash
clawciam idp list
clawciam idp add google --client-id ... --client-secret ...
clawciam idp add apple --client-id ... --team-id ... --key-id ... --private-key-path ./AuthKey.p8
clawciam idp add saml --metadata-url https://idp.example.com/metadata.xml
clawciam idp remove tiktok
clawciam idp attach google --user-flow SignUpOrSignIn-v2
clawciam doctor   # reports any portal-only gaps
```

### `@clawciam/branding`

```ts
import { pushBranding, getBranding } from '@clawciam/branding';

await pushBranding({
  tenantId: '...',
  locale: 'default',  // or 'es-CL', etc.
  logo: './logo.svg',
  background: './bg.jpg',
  primaryColor: '#c79a4b',
  customCSS: './overrides.css',
});
```

## Multi-tenant token validation (the platform-side win)

The Aisle Platform serves N retailers. Each retailer's app issues tokens from their own CIAM tenant. The platform's API (single deployment) needs to validate tokens from all of them.

```ts
const validator = createValidator({
  acceptedTenants: await loadRetailerTenantsFromDB(),
  // refresh tenant list every 5 min, JWKS every 1h
  reloadTenantsMs: 300_000,
});
```

Internally:
- One JWKS cache per tenant, keyed by tenant ID.
- Token issuer must match `https://{tenantDomain}/{tenantId}/v2.0`.
- Audience check + signature verify via `jose` (already in clawauth, proven).
- Returns normalized `{ sub, email, name, tenantId, retailerId, claims }`.

`retailerId` is an opaque label the platform supplies per tenant in the accepted list — that's how the API routes data scoping (`req.user.retailerId === 'lulu' ⇒ Cosmos partition key 'lulu'`).

## What `doctor` checks

After provisioning:

- ✓ Tenant exists and is reachable
- ✓ App registrations exist with correct redirect URIs
- ✓ User flow exists and is attached
- ✓ All requested IdPs registered AND attached to user flow
- ✓ Branding is pushed
- ✓ Custom domain (if requested) DNS resolves + cert is provisioned
- ⚠ Anything that required a portal click flags as a gap with a remediation link

`doctor` is also runnable standalone: `clawciam doctor --tenant ...`.

## Failure recovery / checkpointing

Provisioning is multi-step; each step writes to `clawciam.state.json`:

```jsonc
{
  "tenantId": "b5...",
  "steps": {
    "tenantCreated": { "ok": true, "at": "2026-05-11T..." },
    "spaAppRegistered": { "ok": true, "clientId": "..." },
    "apiAppRegistered": { "ok": true, "clientId": "..." },
    "userFlowCreated": { "ok": true, "flowId": "..." },
    "googleIdp": { "ok": false, "error": "Graph 403 — needs IdentityProvider.ReadWrite.All" },
    "branding": { "pending": true }
  }
}
```

Re-running `provisioner init` resumes from the first non-OK step. Same idea Ben's bot already does for sprints.

## Security & compliance

- **Threat model + mitigations:** SECURITY.md.
- **Token validation:** RS256 only (CIAM never issues anything else). Reject `none`, reject HS*. JWKS pinned by `kid`.
- **Multi-tenant token mixing prevention:** `iss` MUST match the tenant the audience belongs to. We track `(tenantId, audience)` pairs, not just sets.
- **GDPR `deleteUser`:** server middleware exposes `validator.deleteUser({ tenantId, sub })` — calls Graph DELETE on the user, returns confirmation. Documented as the platform's responsibility to also cascade delete app data.
- **Audit log schema:** structured JSON (`event`, `tenantId`, `actor`, `target`, `at`, `result`). Secret-redacted by core's redactor (regex on `token|secret|key|password|cert`).
- **CI gate:** `npm audit --audit-level=high` blocks merge.

## Comparison vs raw MSAL + CIAM

| Step | Raw MSAL+CIAM | clawciam |
|---|---|---|
| Stand up tenant | Portal: ~15 min | `provisioner init`: 5 min, scripted |
| Register SPA app | Portal: ~10 min, 5 fields | provisioner: included |
| Configure user flow | Portal: ~10 min, 6 screens | provisioner: included |
| Add Google IdP | Portal: ~15 min + Graph guesswork for "attach to flow" | `clawciam idp add google` |
| Add Apple IdP | Portal: ~30 min, .p8 dance, 3 screens | `clawciam idp add apple --private-key-path ...` |
| Push branding | Portal: ~20 min, image upload UI | `clawciam branding push` |
| Wire SPA | MSAL config (~80 LOC) + custom UI + popup/redirect dance | 1 web component tag |
| Wire API | jwt-decode + jwks-rsa + manual issuer check (~50 LOC) | 1 line: `mountExpress(validator)` |
| Multi-tenant validation | Hand-rolled (~200 LOC + JWKS cache) | `acceptedTenants: [...]` |
| **Total time** | **2–3 days for someone who knows MSAL** | **<10 minutes** |

## Open questions (for v1.1)

- Custom domain provisioning: today CIAM custom URL domains are buggy upstream (Aisle hit 302→workforce STS bug for days). Punt to v1.1; v1 supports default `*.ciamlogin.com` only.
- Conditional Access policy authoring: Graph supports it; UX is non-trivial. v1.1.
- Self-service password reset flow customization: Graph partial coverage. v1.1.
- Mobile native SDKs (Swift/Kotlin). v2.

## Versioning

- Semver. v0.x while shape settles. v1.0 once two real retailers are live on it.
- Changesets for releases.

## Repo

- `Carcamo-ben/clawciam` (MIT, public)
- npm scope: `@clawciam` (Ben publishes; CI builds + tests, doesn't publish)
