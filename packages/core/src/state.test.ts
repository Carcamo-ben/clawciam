import { describe, it, expect } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { loadState, saveState, emptyState, recordStep, isStepDone } from './state.js';
import { ClawCiamError } from './errors.js';

describe('state', () => {
  it('returns null when no file', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cciam-'));
    expect(await loadState(path.join(dir, 'nope.json'))).toBeNull();
  });

  it('round-trips empty state', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cciam-'));
    const file = path.join(dir, 's.json');
    const s = emptyState('Lulu');
    await saveState(s, file);
    const loaded = await loadState(file);
    expect(loaded?.retailerName).toBe('Lulu');
  });

  it('records and detects step completion', () => {
    const s = emptyState('X');
    expect(isStepDone(s, 'tenant')).toBe(false);
    recordStep(s, 'tenant', { ok: true });
    expect(isStepDone(s, 'tenant')).toBe(true);
    recordStep(s, 'fail', { ok: false, error: 'boom' });
    expect(isStepDone(s, 'fail')).toBe(false);
  });

  it('throws on corrupt file', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cciam-'));
    const file = path.join(dir, 'bad.json');
    await fs.writeFile(file, '{ not json');
    await expect(loadState(file)).rejects.toBeInstanceOf(ClawCiamError);
  });
});
