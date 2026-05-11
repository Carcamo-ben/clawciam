/**
 * @clawciam/client — Browser SDK.
 *
 * Public API hides MSAL entirely. Consumers never import @azure/msal-browser.
 * MSAL is dynamically imported on first sign-in to keep the initial bundle small.
 */

export interface ClawCiamClientOptions {
  /** URL to fetch clawciam.config.json (recommended for SaaS multi-tenant — same JSON your retailers paste in) */
  configUrl?: string;
  /** OR provide config inline */
  config?: ClawCiamPublicConfig;
  /** override redirect URI (default: window.location.origin + /auth/callback) */
  redirectUri?: string;
  /** popup (default) or redirect */
  flow?: 'popup' | 'redirect';
}

export interface ClawCiamPublicConfig {
  tenantId: string;
  tenantDomain: string;
  spaClientId: string;
  authority: string;
  scopes: string[];
}

export interface ClawCiamClientUser {
  sub: string;
  email?: string;
  name?: string;
  tenantId: string;
}

export interface ClawCiamClient {
  signIn(): Promise<ClawCiamClientUser>;
  signOut(): Promise<void>;
  getAccessToken(scopes?: string[]): Promise<string>;
  getUser(): ClawCiamClientUser | null;
  onAuthChange(cb: (user: ClawCiamClientUser | null) => void): () => void;
}

interface MsalLike {
  PublicClientApplication: new (cfg: unknown) => MsalAppLike;
  EventType: Record<string, string>;
  InteractionRequiredAuthError: new () => Error;
}
interface MsalAppLike {
  initialize(): Promise<void>;
  loginPopup(req: unknown): Promise<MsalAuthResult>;
  loginRedirect(req: unknown): Promise<void>;
  handleRedirectPromise(): Promise<MsalAuthResult | null>;
  acquireTokenSilent(req: unknown): Promise<MsalAuthResult>;
  acquireTokenPopup(req: unknown): Promise<MsalAuthResult>;
  getAllAccounts(): MsalAccount[];
  setActiveAccount(account: MsalAccount | null): void;
  getActiveAccount(): MsalAccount | null;
  logoutPopup(req?: unknown): Promise<void>;
  logoutRedirect(req?: unknown): Promise<void>;
  addEventCallback(cb: (msg: { eventType: string; payload?: unknown }) => void): string;
}
interface MsalAuthResult { account: MsalAccount; accessToken: string; idTokenClaims?: Record<string, unknown> }
interface MsalAccount { localAccountId: string; username?: string; name?: string; tenantId: string; idTokenClaims?: Record<string, unknown> }

export async function createClawCiamClient(options: ClawCiamClientOptions): Promise<ClawCiamClient> {
  const cfg = await resolveConfig(options);
  const redirectUri = options.redirectUri ?? `${window.location.origin}/auth/callback`;
  const flow = options.flow ?? 'popup';

  // Dynamic import — bundlers will code-split this.
  const msal = (await import('@azure/msal-browser')) as unknown as MsalLike;
  const app = new msal.PublicClientApplication({
    auth: {
      clientId: cfg.spaClientId,
      authority: cfg.authority,
      knownAuthorities: [cfg.tenantDomain],
      redirectUri,
      navigateToLoginRequestUrl: false,
    },
    cache: { cacheLocation: 'sessionStorage', storeAuthStateInCookie: false },
  });
  await app.initialize();

  // Handle redirect-flow callback if we just landed there.
  await app.handleRedirectPromise().catch(() => null);

  const subscribers = new Set<(u: ClawCiamClientUser | null) => void>();
  function emit(): void {
    const u = currentUser();
    for (const cb of subscribers) { try { cb(u); } catch { /* swallow */ } }
  }

  app.addEventCallback((msg) => {
    if (msg.eventType === msal.EventType['LOGIN_SUCCESS'] || msg.eventType === msal.EventType['LOGOUT_SUCCESS']) emit();
  });

  function currentUser(): ClawCiamClientUser | null {
    const acct = app.getActiveAccount() ?? app.getAllAccounts()[0] ?? null;
    if (!acct) return null;
    if (!app.getActiveAccount()) app.setActiveAccount(acct);
    return {
      sub: acct.localAccountId,
      email: acct.username,
      name: acct.name,
      tenantId: acct.tenantId,
    };
  }

  return {
    async signIn(): Promise<ClawCiamClientUser> {
      const req = { scopes: cfg.scopes, redirectUri };
      let result: MsalAuthResult;
      if (flow === 'popup') {
        result = await app.loginPopup(req);
      } else {
        await app.loginRedirect(req);
        // Browser navigates away; this won't actually return.
        throw new Error('redirected');
      }
      app.setActiveAccount(result.account);
      emit();
      return {
        sub: result.account.localAccountId,
        email: result.account.username,
        name: result.account.name,
        tenantId: result.account.tenantId,
      };
    },
    async signOut(): Promise<void> {
      if (flow === 'popup') await app.logoutPopup();
      else await app.logoutRedirect();
      emit();
    },
    async getAccessToken(scopes?: string[]): Promise<string> {
      const acct = app.getActiveAccount() ?? app.getAllAccounts()[0];
      if (!acct) throw new Error('not_signed_in');
      const req = { scopes: scopes ?? cfg.scopes, account: acct, redirectUri };
      try {
        const r = await app.acquireTokenSilent(req);
        return r.accessToken;
      } catch (err) {
        if (err && (err as Error).constructor?.name === 'InteractionRequiredAuthError') {
          const r = await app.acquireTokenPopup(req);
          return r.accessToken;
        }
        throw err;
      }
    },
    getUser(): ClawCiamClientUser | null {
      return currentUser();
    },
    onAuthChange(cb): () => void {
      subscribers.add(cb);
      cb(currentUser());
      return () => subscribers.delete(cb);
    },
  };
}

async function resolveConfig(opts: ClawCiamClientOptions): Promise<ClawCiamPublicConfig> {
  if (opts.config) return validateConfig(opts.config);
  if (opts.configUrl) {
    const res = await fetch(opts.configUrl, { credentials: 'omit' });
    if (!res.ok) throw new Error(`failed to fetch ${opts.configUrl}: ${res.status}`);
    return validateConfig(await res.json());
  }
  throw new Error('createClawCiamClient: provide options.config or options.configUrl');
}

function validateConfig(cfg: unknown): ClawCiamPublicConfig {
  const c = cfg as Partial<ClawCiamPublicConfig> & Record<string, unknown>;
  for (const key of ['tenantId', 'tenantDomain', 'spaClientId', 'authority'] as const) {
    if (typeof c[key] !== 'string') throw new Error(`config.${key} must be a string`);
  }
  if (!Array.isArray(c.scopes)) throw new Error('config.scopes must be an array');
  return {
    tenantId: c.tenantId!,
    tenantDomain: c.tenantDomain!,
    spaClientId: c.spaClientId!,
    authority: c.authority!,
    scopes: c.scopes,
  };
}
