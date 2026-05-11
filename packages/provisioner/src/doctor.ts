/**
 * Doctor — diagnostics on a CIAM tenant. Reports portal-only gaps.
 */
import type { GraphClient } from '@clawciam/core';
import type { ClawCiamConfig } from '@clawciam/core';
import { listIdps } from './idps.js';

export interface DoctorFinding {
  kind: 'ok' | 'warn' | 'error' | 'portal-gap';
  area: string;
  message: string;
  remediation?: string;
}

export interface DoctorReport {
  ok: boolean;
  findings: DoctorFinding[];
}

export async function doctor(graph: GraphClient, config: ClawCiamConfig): Promise<DoctorReport> {
  const findings: DoctorFinding[] = [];

  // SPA app exists with redirect URIs?
  try {
    const spa = await graph.get<{ spa?: { redirectUris?: string[] } }>(
      `/applications(appId='${config.spaClientId}')?$select=spa`,
      { nullOn404: true },
    );
    if (!spa) {
      findings.push({ kind: 'error', area: 'spa-app', message: `SPA app ${config.spaClientId} not found` });
    } else {
      const have = new Set(spa.spa?.redirectUris ?? []);
      const missing = config.redirectUris.filter((u) => !have.has(u));
      if (missing.length) {
        findings.push({ kind: 'warn', area: 'spa-app', message: `Missing redirect URIs: ${missing.join(', ')}`, remediation: 'Re-run provisioner init.' });
      } else {
        findings.push({ kind: 'ok', area: 'spa-app', message: 'SPA redirect URIs match' });
      }
    }
  } catch (err) {
    findings.push({ kind: 'error', area: 'spa-app', message: (err as Error).message });
  }

  // API app
  try {
    const api = await graph.get<unknown>(`/applications(appId='${config.apiClientId}')?$select=id,identifierUris`, { nullOn404: true });
    if (!api) findings.push({ kind: 'error', area: 'api-app', message: `API app ${config.apiClientId} not found` });
    else findings.push({ kind: 'ok', area: 'api-app', message: 'API app found' });
  } catch (err) {
    findings.push({ kind: 'error', area: 'api-app', message: (err as Error).message });
  }

  // IdPs
  try {
    const idps = await listIdps(graph);
    for (const want of config.idps) {
      if (idps.some((i) => i.kind === want)) findings.push({ kind: 'ok', area: 'idp', message: `IdP ${want} present` });
      else findings.push({ kind: 'error', area: 'idp', message: `IdP ${want} missing`, remediation: `Run: clawciam idp add ${want} ...` });
    }
  } catch (err) {
    findings.push({ kind: 'error', area: 'idp', message: (err as Error).message });
  }

  // Custom domain — portal-only today
  if (/[a-z]+\.[a-z]+/i.test(config.tenantDomain) && !config.tenantDomain.endsWith('.ciamlogin.com')) {
    findings.push({
      kind: 'portal-gap',
      area: 'custom-domain',
      message: `Custom domain ${config.tenantDomain} requires manual verification + cert provisioning in External ID portal.`,
      remediation: 'External ID > Custom URL domains > Add domain. See MEMORY.md notes — the upstream redirect to workforce STS may break discovery; verify with `curl https://<domain>/<tenantId>/v2.0/.well-known/openid-configuration` before flipping authority.',
    });
  }

  const ok = !findings.some((f) => f.kind === 'error');
  return { ok, findings };
}
