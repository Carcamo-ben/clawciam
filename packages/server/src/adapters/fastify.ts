/**
 * Fastify adapter. Decorates request with `request.user` on success.
 * Usage:
 *   fastify.register(fastifyClawCiam, { validator });
 */
import type { Validator } from '../validator.js';

interface FastifyLike {
  decorateRequest?: (name: string, value: unknown) => void;
  addHook: (name: 'preHandler', fn: (req: unknown, reply: unknown) => Promise<void>) => void;
}
interface FastifyReqLike {
  headers: Record<string, string | string[] | undefined>;
  // populated by us
  user?: unknown;
}
interface FastifyReplyLike {
  code: (n: number) => { send: (b: unknown) => void };
}

export interface FastifyClawCiamPluginOpts {
  validator: Validator;
  optional?: boolean;
}

export async function fastifyClawCiam(fastify: FastifyLike, opts: FastifyClawCiamPluginOpts): Promise<void> {
  const { validator, optional } = opts;
  fastify.decorateRequest?.('user', null);
  fastify.addHook('preHandler', async (request, reply) => {
    const req = request as FastifyReqLike;
    const rep = reply as FastifyReplyLike;
    const h = req.headers['authorization'];
    const headerStr = Array.isArray(h) ? h[0] : h;
    const outcome = await validator.verifyHeader(headerStr);
    if (!outcome.ok) {
      if (optional) return;
      rep.code(401).send({ error: outcome.code, message: outcome.message });
      return;
    }
    req.user = outcome.user;
  });
}

// Fastify recognizes `default.fastifyPlugin` ABI hints; consumer can wrap with fastify-plugin if needed.
export default fastifyClawCiam;
