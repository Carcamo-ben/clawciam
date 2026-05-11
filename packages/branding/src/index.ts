/**
 * @clawciam/branding — push tenant branding via Microsoft Graph.
 *
 * Endpoint: /organization/{tenantId}/branding/localizations/{locale}
 * (PATCH JSON for colors / strings; PUT image streams for logo / background.)
 *
 * Requires Graph scope: Organization.ReadWrite.All
 */
import { promises as fs } from 'node:fs';
import { GraphClient } from '@clawciam/core';

export interface PushBrandingInput {
  graph: GraphClient;
  tenantId?: string;       // when present we target /organization/{tenantId}/...
  locale?: string;         // 'default' or e.g. 'es-CL'
  primaryColor?: string;   // hex like '#c79a4b'
  signInPageText?: string;
  usernameHintText?: string;
  logoPath?: string;
  backgroundPath?: string;
  /** raw CSS overrides (CIAM "company branding" supports limited CSS injection) */
  customCSS?: string;
}

export async function pushBranding(input: PushBrandingInput): Promise<{ ok: true }> {
  const locale = input.locale ?? 'default';
  const base = input.tenantId ? `/organization/${input.tenantId}/branding/localizations/${locale}` : `/organization/branding/localizations/${locale}`;

  // Ensure localization exists (PATCH-or-create-via-PATCH idiom: try PATCH, fall back to POST).
  const body: Record<string, unknown> = {};
  if (input.signInPageText) body.signInPageText = input.signInPageText;
  if (input.usernameHintText) body.usernameHintText = input.usernameHintText;
  if (input.primaryColor) {
    body.backgroundColor = input.primaryColor;
  }
  if (Object.keys(body).length) {
    try {
      await input.graph.patch(base, body);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'graph_not_found') {
        await input.graph.post(`/organization${input.tenantId ? `/${input.tenantId}` : ''}/branding/localizations`, { id: locale, ...body });
      } else { throw err; }
    }
  }

  if (input.logoPath) await uploadAsset(input.graph, `${base}/bannerLogo`, input.logoPath, 'image/png');
  if (input.backgroundPath) await uploadAsset(input.graph, `${base}/backgroundImage`, input.backgroundPath, 'image/png');
  if (input.customCSS) await uploadAsset(input.graph, `${base}/customCSS`, input.customCSS, 'text/css', /*raw*/ true);

  return { ok: true };
}

async function uploadAsset(graph: GraphClient, path: string, source: string, contentType: string, raw = false): Promise<void> {
  const data = raw ? source : await fs.readFile(source);
  // GraphClient is JSON-only by default; for binary we go straight to fetch via internal trick:
  //   we use request<unknown>('PUT', ...) with stringified body — that won't work for bytes.
  // Workaround: bypass the JSON request and use globalThis.fetch directly with the SAME token the client has.
  const token = await (graph as unknown as { opts: { accessToken?: string; tokenProvider?: () => Promise<string> } }).opts;
  const accessToken = token.accessToken ?? (await token.tokenProvider!());
  const url = `https://graph.microsoft.com/v1.0${path}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': contentType,
    },
    body: data as unknown as BodyInit,
  });
  if (!res.ok) throw new Error(`Branding upload PUT ${path} -> ${res.status} ${await res.text()}`);
}
