/**
 * User flow (a.k.a. authentication-method policy / b2cUserFlow / authenticationEventsFlow)
 * management. CIAM uses `/identity/authenticationEventsFlows` (beta) for new flows
 * and `/identity/b2cUserFlows` (v1) for legacy ones. We default to authenticationEventsFlows.
 */
import type { GraphClient } from '@clawciam/core';

export interface UserFlow {
  id: string;
  displayName: string;
}

export async function ensureUserFlow(graph: GraphClient, displayName: string): Promise<UserFlow> {
  const existing = await findFlow(graph, displayName);
  if (existing) return existing;

  const created = await graph.post<{ id: string; displayName: string }>(
    '/identity/authenticationEventsFlows',
    {
      '@odata.type': '#microsoft.graph.externalUsersSelfServiceSignUpEventsFlow',
      displayName,
      onAuthenticationMethodLoadStart: {
        '@odata.type': '#microsoft.graph.onAuthenticationMethodLoadStartExternalUsersSelfServiceSignUp',
        identityProviders: [],
      },
    },
    { beta: true },
  );
  return { id: created.id, displayName: created.displayName };
}

export async function attachAppToFlow(graph: GraphClient, flowId: string, appId: string): Promise<void> {
  await graph.post(
    `/identity/authenticationEventsFlows/${flowId}/microsoft.graph.externalUsersSelfServiceSignUpEventsFlow/conditions/applications/includeApplications`,
    { appId },
    { beta: true },
  );
}

export async function attachIdpToFlow(graph: GraphClient, flowId: string, idpRefId: string): Promise<void> {
  await graph.post(
    `/identity/authenticationEventsFlows/${flowId}/microsoft.graph.externalUsersSelfServiceSignUpEventsFlow/onAuthenticationMethodLoadStart/microsoft.graph.onAuthenticationMethodLoadStartExternalUsersSelfServiceSignUp/identityProviders/$ref`,
    { '@odata.id': `https://graph.microsoft.com/beta/identity/identityProviders/${idpRefId}` },
    { beta: true },
  );
}

export async function listFlowIdps(graph: GraphClient, flowId: string): Promise<Array<{ id: string; displayName: string }>> {
  const res = await graph.get<{ value: Array<{ id: string; displayName: string }> }>(
    `/identity/authenticationEventsFlows/${flowId}/microsoft.graph.externalUsersSelfServiceSignUpEventsFlow/onAuthenticationMethodLoadStart/microsoft.graph.onAuthenticationMethodLoadStartExternalUsersSelfServiceSignUp/identityProviders`,
    { beta: true },
  );
  return res.value ?? [];
}

async function findFlow(graph: GraphClient, displayName: string): Promise<UserFlow | null> {
  const res = await graph.get<{ value: Array<{ id: string; displayName: string }> }>(
    `/identity/authenticationEventsFlows?$filter=displayName eq '${displayName.replace(/'/g, "''")}'`,
    { beta: true },
  );
  const first = res.value?.[0];
  return first ? { id: first.id, displayName: first.displayName } : null;
}
