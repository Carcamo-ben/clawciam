/** Public types shared across clawciam packages. */

export type IdpKind = 'google' | 'apple' | 'meta' | 'tiktok' | 'oidc' | 'saml';

export interface GoogleIdpConfig {
  kind: 'google';
  clientId: string;
  clientSecret: string;
}
export interface AppleIdpConfig {
  kind: 'apple';
  clientId: string;
  teamId: string;
  keyId: string;
  privateKeyPem: string;
}
export interface MetaIdpConfig {
  kind: 'meta';
  clientId: string;
  clientSecret: string;
}
export interface TikTokIdpConfig {
  kind: 'tiktok';
  clientId: string;
  clientSecret: string;
}
export interface OidcIdpConfig {
  kind: 'oidc';
  displayName: string;
  clientId: string;
  clientSecret: string;
  metadataUrl: string;
  scopes?: string[];
}
export interface SamlIdpConfig {
  kind: 'saml';
  displayName: string;
  metadataUrl: string;
}

export type IdpConfig =
  | GoogleIdpConfig
  | AppleIdpConfig
  | MetaIdpConfig
  | TikTokIdpConfig
  | OidcIdpConfig
  | SamlIdpConfig;

export interface BrandConfig {
  primaryColor?: string;
  /** path or remote URL for the logo (provisioner reads it) */
  logoPath?: string;
  /** path or remote URL for the sign-in background */
  backgroundPath?: string;
  /** raw CSS overrides */
  customCSS?: string;
  /** locale, defaults to 'default' */
  locale?: string;
}

export interface ClawCiamConfig {
  /** External ID tenant ID (GUID) */
  tenantId: string;
  /** Tenant default domain, e.g. lulubridal.ciamlogin.com */
  tenantDomain: string;
  /** SPA app registration client id */
  spaClientId: string;
  /** API app registration client id */
  apiClientId: string;
  /** OIDC authority URL */
  authority: string;
  /** User flow name (a.k.a. policy name) */
  userFlow: string;
  /** Redirect URIs registered on the SPA app */
  redirectUris: string[];
  /** IdP kinds enabled on the user flow */
  idps: IdpKind[];
  /** Default scopes the SPA should request */
  scopes: string[];
  /** Optional opaque retailer tag the platform sets to scope user data */
  retailerId?: string;
}

export interface AcceptedTenant {
  tenantId: string;
  /** API audience (== apiClientId, OR `api://<apiClientId>`) */
  audience: string;
  /** Optional opaque label propagated into req.user.retailerId */
  retailerId?: string;
}

export interface ProvisionStepResult {
  ok: boolean;
  at: string;
  error?: string;
  data?: Record<string, unknown>;
}

export interface ProvisionState {
  retailerName: string;
  tenantId?: string;
  startedAt: string;
  steps: Record<string, ProvisionStepResult>;
  warnings: string[];
}
