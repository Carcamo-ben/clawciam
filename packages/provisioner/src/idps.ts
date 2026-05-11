/**
 * Identity Provider management via Microsoft Graph.
 * Endpoint: /identity/identityProviders (beta).
 *
 * Scopes required: IdentityProvider.ReadWrite.All
 */
import type { GraphClient, IdpConfig, IdpKind } from '@clawciam/core';
import { ClawCiamError } from '@clawciam/core';

export interface IdpRecord {
  id: string;
  displayName: string;
  kind: IdpKind;
}

const KIND_TO_ODATA: Record<IdpKind, string> = {
  google:  '#microsoft.graph.socialIdentityProvider',
  apple:   '#microsoft.graph.appleManagedIdentityProvider',
  meta:    '#microsoft.graph.socialIdentityProvider',
  tiktok:  '#microsoft.graph.socialIdentityProvider',
  oidc:    '#microsoft.graph.openIdConnectIdentityProvider',
  saml:    '#microsoft.graph.samlOrWsFedExternalDomainFederation',
};

const KIND_TO_DISPLAY: Record<IdpKind, string> = {
  google: 'Google',
  apple:  'Apple',
  meta:   'Facebook',
  tiktok: 'TikTok',
  oidc:   'Custom OIDC',
  saml:   'SAML',
};

export async function listIdps(graph: GraphClient): Promise<IdpRecord[]> {
  const res = await graph.get<{ value: Array<{ id: string; displayName: string; '@odata.type'?: string; identityProviderType?: string }> }>(
    '/identity/identityProviders',
    { beta: true },
  );
  return (res.value ?? []).map((r) => ({
    id: r.id,
    displayName: r.displayName,
    kind: kindFromType(r['@odata.type'], r.identityProviderType, r.displayName),
  }));
}

export async function addOrUpdateIdp(graph: GraphClient, idp: IdpConfig): Promise<IdpRecord> {
  const body = buildIdpBody(idp);
  const displayName = body.displayName as string;
  const existing = await findIdpByDisplayName(graph, displayName);
  if (existing) {
    await graph.patch(`/identity/identityProviders/${existing.id}`, body, { beta: true });
    return { id: existing.id, displayName, kind: idp.kind };
  }
  const created = await graph.post<{ id: string; displayName: string }>('/identity/identityProviders', body, { beta: true });
  return { id: created.id, displayName: created.displayName, kind: idp.kind };
}

export async function removeIdp(graph: GraphClient, idpId: string): Promise<void> {
  await graph.delete(`/identity/identityProviders/${idpId}`, { beta: true });
}

async function findIdpByDisplayName(graph: GraphClient, displayName: string) {
  const all = await listIdps(graph);
  return all.find((i) => i.displayName === displayName) ?? null;
}

function kindFromType(odataType: string | undefined, identityProviderType: string | undefined, displayName: string): IdpKind {
  if (odataType?.includes('apple')) return 'apple';
  if (odataType?.includes('openIdConnect')) return 'oidc';
  if (odataType?.includes('samlOrWsFed')) return 'saml';
  const t = (identityProviderType ?? '').toLowerCase();
  if (t === 'google' || displayName === 'Google') return 'google';
  if (t === 'facebook' || displayName === 'Facebook') return 'meta';
  if (t === 'tiktok' || displayName === 'TikTok') return 'tiktok';
  return 'oidc';
}

function buildIdpBody(idp: IdpConfig): Record<string, unknown> {
  const odataType = KIND_TO_ODATA[idp.kind];
  const displayName = KIND_TO_DISPLAY[idp.kind];

  switch (idp.kind) {
    case 'google':
    case 'meta':
    case 'tiktok':
      return {
        '@odata.type': odataType,
        displayName,
        identityProviderType: idp.kind === 'meta' ? 'Facebook' : idp.kind === 'google' ? 'Google' : 'TikTok',
        clientId: idp.clientId,
        clientSecret: idp.clientSecret,
      };
    case 'apple':
      return {
        '@odata.type': odataType,
        displayName,
        developerId: idp.teamId,
        serviceId: idp.clientId,
        keyId: idp.keyId,
        privateKey: idp.privateKeyPem,
      };
    case 'oidc':
      return {
        '@odata.type': odataType,
        displayName: idp.displayName,
        clientId: idp.clientId,
        clientSecret: idp.clientSecret,
        wellKnownEndpoint: idp.metadataUrl,
        scope: (idp.scopes ?? ['openid', 'profile', 'email']).join(' '),
        responseType: 'code',
      };
    case 'saml':
      return {
        '@odata.type': odataType,
        displayName: idp.displayName,
        metadataExchangeUri: idp.metadataUrl,
      };
    default: {
      const exhaustive: never = idp;
      throw new ClawCiamError('idp_not_supported', `Unsupported IdP: ${JSON.stringify(exhaustive)}`);
    }
  }
}
