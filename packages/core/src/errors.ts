/** Typed errors for clawciam. Stable codes — consumers may switch on `code`. */

export type ClawCiamErrorCode =
  | 'graph_unauthorized'
  | 'graph_forbidden'
  | 'graph_not_found'
  | 'graph_conflict'
  | 'graph_throttled'
  | 'graph_unknown'
  | 'invalid_token'
  | 'invalid_issuer'
  | 'invalid_audience'
  | 'unknown_tenant'
  | 'config_invalid'
  | 'idp_not_supported'
  | 'portal_only_gap'
  | 'state_corrupt';

export class ClawCiamError extends Error {
  code: ClawCiamErrorCode;
  status?: number;
  details?: unknown;

  constructor(code: ClawCiamErrorCode, message: string, opts: { status?: number; details?: unknown } = {}) {
    super(message);
    this.name = 'ClawCiamError';
    this.code = code;
    this.status = opts.status;
    this.details = opts.details;
  }
}

export function fromGraphStatus(status: number, body?: unknown, hint?: string): ClawCiamError {
  const msg = hint ?? `Graph API returned ${status}`;
  switch (status) {
    case 401: return new ClawCiamError('graph_unauthorized', msg, { status, details: body });
    case 403: return new ClawCiamError('graph_forbidden', msg, { status, details: body });
    case 404: return new ClawCiamError('graph_not_found', msg, { status, details: body });
    case 409: return new ClawCiamError('graph_conflict', msg, { status, details: body });
    case 429: return new ClawCiamError('graph_throttled', msg, { status, details: body });
    default:  return new ClawCiamError('graph_unknown', msg, { status, details: body });
  }
}
