/** Provision-state checkpointing helpers. JSON file based. */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ProvisionState, ProvisionStepResult } from './types.js';
import { ClawCiamError } from './errors.js';

export const DEFAULT_STATE_FILE = 'clawciam.state.json';

export async function loadState(filePath: string = DEFAULT_STATE_FILE): Promise<ProvisionState | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as ProvisionState;
    if (!parsed || typeof parsed !== 'object' || !parsed.steps) {
      throw new ClawCiamError('state_corrupt', `Invalid state file: ${filePath}`);
    }
    return parsed;
  } catch (err: unknown) {
    if (isEnoent(err)) return null;
    if (err instanceof ClawCiamError) throw err;
    throw new ClawCiamError('state_corrupt', `Failed to read state ${filePath}: ${(err as Error).message}`);
  }
}

export async function saveState(state: ProvisionState, filePath: string = DEFAULT_STATE_FILE): Promise<void> {
  const dir = path.dirname(path.resolve(filePath));
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(state, null, 2), 'utf8');
}

export function emptyState(retailerName: string): ProvisionState {
  return {
    retailerName,
    startedAt: new Date().toISOString(),
    steps: {},
    warnings: [],
  };
}

export function recordStep(state: ProvisionState, name: string, result: Omit<ProvisionStepResult, 'at'>): ProvisionState {
  state.steps[name] = { ...result, at: new Date().toISOString() };
  return state;
}

export function isStepDone(state: ProvisionState, name: string): boolean {
  return state.steps[name]?.ok === true;
}

function isEnoent(err: unknown): boolean {
  return !!err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'ENOENT';
}
