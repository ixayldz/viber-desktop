import type { ProviderId, TeamMember } from '@viber-desktop/contracts';

export type PresetId = 'duo' | 'checked' | 'full';
const order: ProviderId[] = ['codex', 'claude', 'acp'];
// Ready-made teams from the accounts that are signed in. The lead stays the chosen model. Different
// companies come first, because models of one family tend to miss the same mistakes.
export function teamPresets(lead: ProviderId, ready: ProviderId[]): Record<PresetId, TeamMember[]> {
  const pool = order.filter((p) => ready.includes(p));
  const pick = (taken: ProviderId[]) =>
    [...(pool.length ? pool : [lead])].sort(
      (a, b) =>
        taken.filter((p) => p === a).length - taken.filter((p) => p === b).length ||
        order.indexOf(a) - order.indexOf(b),
    )[0] ?? lead;
  const first = pick([lead]);
  const second = pick([lead, first]);
  // A verifier has to differ from those who write. Being the lead's model matters less.
  const verifier = (writers: ProviderId[]) => pick([...writers, ...writers, lead]);
  const implement = (provider: ProviderId): TeamMember => ({ provider, role: 'implement' });
  const verify = (provider: ProviderId): TeamMember => ({ provider, role: 'verify' });
  return {
    duo: [implement(first)],
    checked: [implement(first), verify(verifier([first]))],
    full: [implement(first), implement(second), verify(verifier([first, second]))],
  };
}
