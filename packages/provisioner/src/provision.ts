/**
 * High-level provisioning orchestrator. Idempotent — safe to re-run after partial failures.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  GraphClient, type GraphClientOptions,
  emptyState, loadState, saveState, recordStep, isStepDone,
  type ProvisionState, type IdpConfig, type ClawCiamConfig, type BrandConfig,
  redact,
} from '@clawciam/core';
import { ensureSpaApp, ensureApiApp, type AppRegistration } from './apps.js';
import { ensureUserFlow, attachAppToFlow, attachIdpToFlow, listFlowIdps } from './userflow.js';
import { addOrUpdateIdp } from './idps.js';

export interface ProvisionTenantInput {
  retailerName: string;
  retailerId?: string;
  /** Pre-existing CIAM tenant ID. v1 does NOT auto-create new tenants
   *  (Microsoft requires Azure subscription + portal for first-time tenant creation,
   *  which we report as a portal-only gap in `doctor`). v1 configures an existing tenant. */
  tenantId: string;
  tenantDomain: string;
  /** Graph access token OR a tokenProvider; same as GraphClient. */
  graph: Pick<GraphClientOptions, 'accessToken' | 'tokenProvider' | 'fetchImpl' | 'onLog'>;

  spaDisplayName?: string;
  apiDisplayName?: string;
  redirectUris: string[];
  apiScopes?: string[];
  userFlowName?: string;
  idps?: IdpConfig[];
  brand?: BrandConfig;

  /** Path for the resumable state checkpoint. Default `./clawciam.state.json`. */
  stateFile?: string;
  /** Path to write the final config. Default `./clawciam.config.json`. */
  configFile?: string;
  /** Skip writing config file (returned in result regardless). */
  skipConfigFile?: boolean;
}

export interface ProvisionTenantResult {
  config: ClawCiamConfig;
  state: ProvisionState;
  warnings: string[];
}

export async function provisionTenant(input: ProvisionTenantInput): Promise<ProvisionTenantResult> {
  validate(input);

  const stateFile = input.stateFile ?? path.resolve('./clawciam.state.json');
  const existing = await loadState(stateFile);
  const state: ProvisionState = existing ?? emptyState(input.retailerName);
  state.tenantId = input.tenantId;
  await saveState(state, stateFile);

  const graph = new GraphClient({
    ...input.graph,
    onLog: input.graph.onLog
      ? (entry) => input.graph.onLog!(redact(entry))
      : undefined,
  });

  const spaName = input.spaDisplayName ?? `${input.retailerName} SPA`;
  const apiName = input.apiDisplayName ?? `${input.retailerName} API`;
  const flowName = input.userFlowName ?? 'SignUpOrSignIn';

  // Step 1: SPA app
  let spa: AppRegistration;
  if (isStepDone(state, 'spaApp')) {
    spa = state.steps.spaApp!.data as unknown as AppRegistration;
  } else {
    spa = await ensureSpaApp(graph, { displayName: spaName, redirectUris: input.redirectUris });
    recordStep(state, 'spaApp', { ok: true, data: spa as unknown as Record<string, unknown> });
    await saveState(state, stateFile);
  }

  // Step 2: API app
  let api: AppRegistration;
  if (isStepDone(state, 'apiApp')) {
    api = state.steps.apiApp!.data as unknown as AppRegistration;
  } else {
    api = await ensureApiApp(graph, { displayName: apiName, scopes: input.apiScopes });
    recordStep(state, 'apiApp', { ok: true, data: api as unknown as Record<string, unknown> });
    await saveState(state, stateFile);
  }

  // Step 3: User flow
  let flowId: string;
  if (isStepDone(state, 'userFlow')) {
    flowId = String(state.steps.userFlow!.data?.id);
  } else {
    const flow = await ensureUserFlow(graph, flowName);
    flowId = flow.id;
    recordStep(state, 'userFlow', { ok: true, data: flow as unknown as Record<string, unknown> });
    await saveState(state, stateFile);
  }

  // Step 4: Attach SPA to flow
  if (!isStepDone(state, 'attachSpaToFlow')) {
    try {
      await attachAppToFlow(graph, flowId, spa.appId);
      recordStep(state, 'attachSpaToFlow', { ok: true });
    } catch (err) {
      // Already attached → 409 — treat as success.
      const code = (err as { code?: string }).code;
      if (code === 'graph_conflict') {
        recordStep(state, 'attachSpaToFlow', { ok: true, data: { note: 'already attached' } });
      } else {
        recordStep(state, 'attachSpaToFlow', { ok: false, error: (err as Error).message });
        await saveState(state, stateFile);
        throw err;
      }
    }
    await saveState(state, stateFile);
  }

  // Step 5: IdPs
  const idpKinds: string[] = [];
  for (const idp of input.idps ?? []) {
    const stepName = `idp:${idp.kind}`;
    if (isStepDone(state, stepName)) {
      idpKinds.push(idp.kind);
      continue;
    }
    try {
      const rec = await addOrUpdateIdp(graph, idp);
      // attach to flow (idempotent — list first)
      const attached = await listFlowIdps(graph, flowId);
      if (!attached.some((a) => a.id === rec.id)) {
        try { await attachIdpToFlow(graph, flowId, rec.id); } catch (err) {
          if ((err as { code?: string }).code !== 'graph_conflict') throw err;
        }
      }
      recordStep(state, stepName, { ok: true, data: { id: rec.id } });
      idpKinds.push(idp.kind);
    } catch (err) {
      recordStep(state, stepName, { ok: false, error: (err as Error).message });
      state.warnings.push(`IdP ${idp.kind} failed: ${(err as Error).message}`);
    }
    await saveState(state, stateFile);
  }

  // Step 6: Branding (optional, soft-fail)
  if (input.brand && !isStepDone(state, 'branding')) {
    try {
      const { pushBranding } = await import('@clawciam/branding').catch(() => ({ pushBranding: null as null | ((...a: unknown[]) => Promise<unknown>) }));
      if (pushBranding) {
        await pushBranding({ graph, ...input.brand } as never);
        recordStep(state, 'branding', { ok: true });
      } else {
        state.warnings.push('Branding requested but @clawciam/branding not installed; skipping.');
        recordStep(state, 'branding', { ok: false, error: 'branding-package-missing' });
      }
    } catch (err) {
      state.warnings.push(`Branding push failed: ${(err as Error).message}`);
      recordStep(state, 'branding', { ok: false, error: (err as Error).message });
    }
    await saveState(state, stateFile);
  }

  const config: ClawCiamConfig = {
    tenantId: input.tenantId,
    tenantDomain: input.tenantDomain,
    spaClientId: spa.appId,
    apiClientId: api.appId,
    authority: `https://${input.tenantDomain}/${input.tenantId}/v2.0`,
    userFlow: flowName,
    redirectUris: input.redirectUris,
    idps: idpKinds as ClawCiamConfig['idps'],
    scopes: ['openid', 'profile', 'email', `api://${api.appId}/${(input.apiScopes ?? ['user.read'])[0]}`],
    retailerId: input.retailerId,
  };

  if (!input.skipConfigFile) {
    const configFile = input.configFile ?? path.resolve('./clawciam.config.json');
    await fs.writeFile(configFile, JSON.stringify(config, null, 2), 'utf8');
  }

  recordStep(state, 'complete', { ok: true });
  await saveState(state, stateFile);

  return { config, state, warnings: state.warnings };
}

function validate(input: ProvisionTenantInput): void {
  if (!input.retailerName) throw new Error('retailerName required');
  if (!input.tenantId || !/^[0-9a-f-]{36}$/i.test(input.tenantId)) throw new Error('tenantId must be a GUID');
  if (!input.tenantDomain) throw new Error('tenantDomain required');
  if (!input.redirectUris?.length) throw new Error('redirectUris must be non-empty');
  if (!input.graph?.accessToken && !input.graph?.tokenProvider) throw new Error('graph.accessToken or graph.tokenProvider required');
}
