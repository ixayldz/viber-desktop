import { QUOTA_EXHAUSTED, SUBSCRIPTION_UNAVAILABLE, type Turn } from '@viber-desktop/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { readPilot, setPilot, summarize, trackTurn } from '../src/lib/pilot';

afterEach(() => {
  vi.unstubAllGlobals();
});
it('only records opted-in turns once and deletes all measurements when disabled', () => {
  let value: string | null = null;
  vi.stubGlobal('localStorage', {
    getItem: () => value,
    setItem: (_: string, next: string) => {
      value = next;
    },
    removeItem: () => {
      value = null;
    },
  });
  const startedAt = Date.now() + 100;
  const turn = {
    status: 'completed',
    input: { text: 'private' },
    startedAt,
    endedAt: startedAt + 1000,
    verification: 'passed',
  } as Turn;
  const ok = trackTurn(turn, 'claude', 1);
  expect(value).toBeNull();
  setPilot(true, 1);
  trackTurn({ ...turn, startedAt: 0 }, 'claude', 2);
  trackTurn(turn, 'claude', 3);
  trackTurn(turn, 'claude', 3);
  const failed = trackTurn(
    {
      ...turn,
      verification: undefined,
      status: 'failed',
      error: SUBSCRIPTION_UNAVAILABLE,
      endedAt: startedAt + 3000,
    },
    'claude',
    4,
    ok,
  );
  expect(failed).toEqual({ success: turn.endedAt, problem: 'subscription' });
  expect(summarize(readPilot()?.samples ?? [])).toEqual({ n: 2, ok: 1, tests: 1, seconds: 2 });
  expect(value).not.toContain('private');
  expect(value).not.toContain(SUBSCRIPTION_UNAVAILABLE);
  setPilot(false, 4);
  expect(value).toBeNull();
});
it('preserves account diagnostics without storage', () => {
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw Error('disabled');
    },
  });
  expect(trackTurn({ status: 'failed', error: QUOTA_EXHAUSTED } as Turn, 'codex', 5).problem).toBe(
    'quota',
  );
});
