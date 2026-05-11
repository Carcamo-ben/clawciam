import { describe, it, expect } from 'vitest';
import { redact, redactString } from './redactor.js';

describe('redact', () => {
  it('redacts sensitive field names', () => {
    const input = { user: 'alice', password: 'hunter2', client_secret: 'shh', nested: { token: 'abc' } };
    const out = redact(input);
    expect(out.password).toBe('[REDACTED]');
    expect(out.client_secret).toBe('[REDACTED]');
    expect(out.nested.token).toBe('[REDACTED]');
    expect(out.user).toBe('alice');
  });

  it('redacts bearer tokens in strings', () => {
    expect(redactString('authorization: Bearer abc.def.ghi')).toContain('[REDACTED]');
  });

  it('redacts JWTs in strings', () => {
    const jwt = 'eyJhbGciOi.abcdefg.signature1234';
    expect(redactString(`token=${jwt} more`)).toContain('[REDACTED_JWT]');
  });

  it('handles arrays and primitives', () => {
    expect(redact([1, 2])).toEqual([1, 2]);
    expect(redact(null)).toBe(null);
    expect(redact(42)).toBe(42);
  });

  it('redacts JWTs found in strings', () => {
    const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1MSJ9.signature1234567';
    expect(redactString(jwt)).toBe('[REDACTED_JWT]');
  });

  it('does not blow up on circular-free deep nesting', () => {
    const deep = { a: { b: { c: { d: { secret: 'x' } } } } };
    const out = redact(deep);
    expect(out.a.b.c.d.secret).toBe('[REDACTED]');
  });
});
