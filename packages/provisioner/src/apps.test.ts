import { describe, it, expect } from 'vitest';
import { deterministicGuid } from './apps.js';

describe('deterministicGuid', () => {
  it('produces stable GUID format', () => {
    const g = deterministicGuid('seed-x');
    expect(g).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
  it('is stable across calls', () => {
    expect(deterministicGuid('a')).toBe(deterministicGuid('a'));
    expect(deterministicGuid('a')).not.toBe(deterministicGuid('b'));
  });
});
