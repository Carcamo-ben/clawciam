# Onboarding a new retailer

This is the runbook for adding a new wedding-dress retailer (or any white-label customer) to your platform with their own CIAM tenant.

**Total time:** ~10 minutes for someone who already has Azure CLI and the retailer's Google OAuth credentials in hand.

## Pre-reqs

- Azure CLI logged into the **subscription that owns the retailer's CIAM tenant** (`az login`)
- Node 20+
- The retailer's Google OAuth client ID + secret (have them follow `docs/GOOGLE-OAUTH-SETUP.md`)
- (Optional) Apple `.p8` private key, team ID, key ID, service ID
- (Optional) The retailer's logo (PNG, 245×36 px) and sign-in background (1920×1080 PNG/JPG)

## Step-by-step

### 1) Create the CIAM tenant (one-time, portal-only today)

> Microsoft does not yet expose tenant **creation** via Graph for External ID. This is the only portal step. Once the tenant exists, everything else is automated.

1. Go to https://entra.microsoft.com → **External Identities** → **Create a new external tenant**.
2. Tenant name: `lulubridal` → domain becomes `lulubridal.ciamlogin.com`.
3. Region: pick the data residency the retailer needs.
4. Subscription: link to your Azure subscription that pays the bill.
5. Wait ~3 min, copy the **Tenant ID** (GUID).

`clawciam doctor` will flag this as `portal-gap` until Microsoft ships the Graph endpoint.

### 2) Get a Graph token for that tenant

```bash
az login --tenant <NEW_TENANT_ID> --allow-no-subscriptions
export CLAWCIAM_GRAPH_TOKEN=$(az account get-access-token --resource https://graph.microsoft.com --query accessToken -o tsv)
```

The token needs these scopes (admin-consent them in the portal once per tenant under **App registrations → Microsoft Graph Command Line Tools → API permissions**):

- `Application.ReadWrite.All`
- `IdentityProvider.ReadWrite.All`
- `IdentityUserFlow.ReadWrite.All`
- `Organization.ReadWrite.All` (optional, for branding)

### 3) Run the provisioner

```bash
npx clawciam-provisioner init \
  --retailer "Lulu Bridal" \
  --retailer-id lulu \
  --tenant-id <NEW_TENANT_ID> \
  --tenant-domain lulubridal.ciamlogin.com \
  --redirect-uri https://lulubridal.com/auth/callback \
  --redirect-uri http://localhost:8001/auth/callback \
  --idp google:GOOGLE_CLIENT_ID:GOOGLE_CLIENT_SECRET
```

Output: `clawciam.config.json` in the current directory. Hand this to the retailer's dev team (or commit it to their repo — it contains no secrets).

### 4) Push branding (optional)

```ts
import { GraphClient } from '@clawciam/core';
import { pushBranding } from '@clawciam/branding';

const graph = new GraphClient({ accessToken: process.env.CLAWCIAM_GRAPH_TOKEN! });
await pushBranding({
  graph,
  tenantId: 'NEW_TENANT_ID',
  primaryColor: '#c79a4b',
  logoPath: './lulu-logo.png',
  backgroundPath: './lulu-bg.jpg',
  signInPageText: 'Welcome to Lulu Bridal',
});
```

### 5) Wire the SPA

```html
<script type="module">
  import '@clawciam/client/web-component';
</script>
<clawciam-signin config-url="/clawciam.config.json"></clawciam-signin>
```

Or programmatic:

```ts
import { createClawCiamClient } from '@clawciam/client';
const auth = await createClawCiamClient({ configUrl: '/clawciam.config.json' });
await auth.signIn();
const token = await auth.getAccessToken();
```

### 6) Add the tenant to the platform validator

In your platform's API code:

```ts
const acceptedTenants = await loadFromDB();   // include the new retailer row
validator.reload();                            // hot-reload, no API restart
```

Or restart the API and the new tenant flows in via initial config.

### 7) Smoke test

```bash
clawciam doctor --config ./clawciam.config.json
```

Should print `{ "ok": true, ... }`. If `portal-gap` is reported for the tenant itself, that's expected (step 1 above).

### 8) Hand off to retailer dev team

What they need:

- `clawciam.config.json`
- Their own `redirectUri` for production
- The HTML snippet from step 5
- Your platform's API base URL

What they DON'T need:

- Any portal access
- Any MSAL knowledge
- Any Graph API knowledge
- Any CIAM custom-domain / DNS knowledge (until v1.1)

## Updating an existing retailer

Same command, same `--tenant-id`. The provisioner is idempotent — completed steps short-circuit, new redirect URIs / IdPs are merged in.

## Removing a retailer

1. Drop them from your platform's accepted-tenants list (server validator stops accepting their tokens).
2. Optionally `az account tenant delete` to wipe the CIAM tenant entirely (irreversible — backs up nothing).

## Troubleshooting

| Symptom | Cause / Fix |
|---|---|
| `Graph 401 unauthorized` | Token expired. Re-run `az account get-access-token`. |
| `Graph 403 forbidden` on IdP add | Missing `IdentityProvider.ReadWrite.All`. Admin-consent in portal. |
| `Graph 409 conflict` on attach | Already attached. Provisioner treats as success. Re-run if state file is stale. |
| Sign-in pops blank window | SPA `redirectUri` not in app's `spa.redirectUris`. Re-run provisioner with `--redirect-uri`. |
| `endpoints_resolution_error` in MSAL | Authority URL wrong, OR custom domain misconfigured. Stick with `*.ciamlogin.com` until v1.1. |
| Token validator returns `unknown_tenant` | New tenant not in `acceptedTenants`. Add it + `validator.reload()`. |
