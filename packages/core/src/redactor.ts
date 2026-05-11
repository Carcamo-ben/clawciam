/**
 * Secret redactor for audit logs / error reports.
 * Anything matching token|secret|key|password|cert|authorization|bearer is replaced
 * with the literal string "[REDACTED]" — both as field-name match and as substring match.
 */

const SENSITIVE_KEY_RE = /(token|secret|key|password|cert|authorization|bearer|client_assertion)/i;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._\-+/=]+/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_\-]{6,}\.[A-Za-z0-9_\-]{6,}\.[A-Za-z0-9_\-]{6,}\b/g;

export function redactString(input: string): string {
  return input.replace(BEARER_RE, 'Bearer [REDACTED]').replace(JWT_RE, '[REDACTED_JWT]');
}

export function redact<T>(value: T): T {
  if (value == null) return value;
  if (typeof value === 'string') return redactString(value) as unknown as T;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v)) as unknown as T;

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redact(v);
    }
  }
  return out as unknown as T;
}
