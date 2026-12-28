import { expect, it } from 'vitest';
import { teamPresets } from '../src/lib/team-presets';

it('spreads a ready team over the accounts that are signed in', () => {
  const names = (team: Array<{ provider: string; role?: string }>) =>
    team.map((m) => `${m.provider}:${m.role}`);
  const all = teamPresets('claude', ['claude', 'codex', 'acp']);
  expect(names(all.duo)).toEqual(['codex:implement']);
  expect(names(all.checked)).toEqual(['codex:implement', 'acp:verify']);
  expect(names(all.full)).toEqual(['codex:implement', 'acp:implement', 'claude:verify']);
  const two = teamPresets('codex', ['claude', 'codex']);
  expect(names(two.checked)).toEqual(['claude:implement', 'codex:verify']);
  const one = teamPresets('claude', ['claude']);
  expect(names(one.full)).toEqual(['claude:implement', 'claude:implement', 'claude:verify']);
});
