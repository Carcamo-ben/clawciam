/**
 * Express adapter. `req.user` populated on success; 401 on failure.
 * Usage:
 *   app.use(mountExpress(validator));
 *   app.get('/api/me', (req, res) => res.json(req.user));
 */
import type { Validator } from '../validator.js';
import type { ClawCiamUser } from '../types.js';

type ReqLike = {
  headers: Record<string, string | string[] | undefined>;
  user?: ClawCiamUser;
} & Record<string, unknown>;
type ResLike = { status: (n: number) => { json: (b: unknown) => void } };
type NextLike = (err?: unknown) => void;

export function mountExpress(validator: Validator, opts: { optional?: boolean } = {}) {
  return async function clawciamExpressMiddleware(req: ReqLike, res: ResLike, next: NextLike) {
    const h = req.headers['authorization'];
    const headerStr = Array.isArray(h) ? h[0] : h;
    const outcome = await validator.verifyHeader(headerStr);
    if (!outcome.ok) {
      if (opts.optional) return next();
      return res.status(401).json({ error: outcome.code, message: outcome.message });
    }
    req.user = outcome.user;
    next();
  };
}
