/**
 * Azure Functions v4 adapter.
 * Usage:
 *   import { app } from '@azure/functions';
 *   import { withClawCiam } from '@clawciam/server/azure-functions';
 *
 *   app.http('me', { methods: ['GET'], handler: withClawCiam(validator, async (req, ctx) => ({
 *     status: 200,
 *     jsonBody: ctx.user,
 *   })) });
 */
import type { Validator } from '../validator.js';
import type { ClawCiamUser } from '../types.js';

interface AfReqLike {
  headers: { get(name: string): string | null } | Record<string, string | undefined>;
}
interface AfHttpResponse {
  status: number;
  jsonBody?: unknown;
  headers?: Record<string, string>;
}

export interface ClawCiamHandlerCtx {
  user: ClawCiamUser;
}

export type AfHandler<R = AfHttpResponse> = (req: AfReqLike, ctx: ClawCiamHandlerCtx & Record<string, unknown>) => Promise<R>;

export function withClawCiam<R = AfHttpResponse>(validator: Validator, handler: AfHandler<R>) {
  return async (request: AfReqLike, originalCtx: Record<string, unknown>): Promise<R | AfHttpResponse> => {
    const auth = readHeader(request, 'authorization');
    const outcome = await validator.verifyHeader(auth);
    if (!outcome.ok) {
      return { status: 401, jsonBody: { error: outcome.code, message: outcome.message } };
    }
    return handler(request, { ...originalCtx, user: outcome.user });
  };
}

function readHeader(req: AfReqLike, name: string): string | undefined {
  const h = req.headers as { get?: (n: string) => string | null } & Record<string, string | undefined>;
  if (typeof h.get === 'function') return h.get(name) ?? undefined;
  return h[name] ?? h[name.toLowerCase()];
}
