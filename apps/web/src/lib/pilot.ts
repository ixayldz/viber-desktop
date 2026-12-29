import {
  type PilotLog,
  PilotLogSchema,
  type ProviderId,
  QUOTA_EXHAUSTED,
  SUBSCRIPTION_UNAVAILABLE,
  type Turn,
} from '@viber-desktop/contracts';
export type AccountHistory = { success?: number; problem?: 'quota' | 'subscription' | 'failed' };
const key = 'viber-desktop.pilot.v1';
export function readPilot(): PilotLog | null {
  const raw = localStorage.getItem(key);
  return raw ? PilotLogSchema.parse(JSON.parse(raw)) : null;
}
export function setPilot(enabled: boolean, cursor: number) {
  if (!enabled) {
    localStorage.removeItem(key);
    return;
  }
  localStorage.setItem(key, JSON.stringify({ since: Date.now(), cursor, samples: [] }));
}
export function trackTurn(
  turn: Turn,
  provider: ProviderId,
  seq: number,
  previous?: AccountHistory,
): AccountHistory {
  const result = turn.status;
  if (result === 'running') return previous ?? {};
  try {
    const log = readPilot();
    if (log && seq > log.cursor && turn.startedAt >= log.since && turn.endedAt != null) {
      log.cursor = seq;
      log.samples.push({
        provider,
        result,
        durationMs: Math.max(0, turn.endedAt - turn.startedAt),
        verified: turn.verification === 'passed',
      });
      log.samples = log.samples.slice(-500);
      localStorage.setItem(key, JSON.stringify(log));
    }
  } catch {
    /* Storage availability must never block a turn. */
  }
  if (result === 'completed') return { success: turn.endedAt };
  if (result === 'interrupted') return previous ?? {};
  return {
    success: previous?.success,
    problem:
      turn.error === SUBSCRIPTION_UNAVAILABLE
        ? 'subscription'
        : turn.error === QUOTA_EXHAUSTED
          ? 'quota'
          : 'failed',
  };
}
export function summarize(samples: PilotLog['samples']) {
  const times = samples.map((s) => s.durationMs).sort((a, b) => a - b);
  const n = times.length;
  const mid = Math.floor(n / 2);
  const ms = n ? ((times[mid] ?? 0) + (times[n - 1 - mid] ?? 0)) / 2 : 0;
  return {
    n,
    ok: samples.filter((s) => s.result === 'completed').length,
    tests: samples.filter((s) => s.verified).length,
    seconds: Math.round(ms / 100) / 10,
  };
}
