import type { ProviderCapacity } from '@viber-desktop/contracts';
import { expect, it } from 'vitest';
import { recommendPipeline } from '../src/routing.js';

const codex: ProviderCapacity = {
  provider: 'codex',
  installed: true,
  authenticated: true,
  remainingPercent: 75,
  active: 0,
};
const claude: ProviderCapacity = { ...codex, provider: 'claude', remainingPercent: null };
const acp: ProviderCapacity = { ...claude, provider: 'acp' };
it('keeps role preferences and chooses an independent evaluator under load', () => {
  expect(recommendPipeline([codex, claude]).roles).toEqual({
    planner: 'claude',
    generator: 'codex',
    evaluator: 'claude',
  });
  expect(recommendPipeline([{ ...codex, active: 2 }, claude]).roles).toEqual({
    planner: 'claude',
    generator: 'claude',
    evaluator: 'codex',
  });
  expect(recommendPipeline([codex]).roles).toEqual({
    planner: 'codex',
    generator: 'codex',
    evaluator: 'codex',
  });
});
it('reserves low capacity and rejects exhausted, unavailable and unverified providers', () => {
  expect(recommendPipeline([{ ...codex, remainingPercent: 10 }, claude]).roles?.generator).toBe(
    'claude',
  );
  expect(
    recommendPipeline([
      { ...codex, remainingPercent: 0 },
      { ...claude, authenticated: false },
      { ...acp, authenticated: null },
      { ...codex, installed: false },
      { ...claude, provider: 'mock' },
    ]).roles,
  ).toBeNull();
  expect(recommendPipeline([acp]).roles).toBeNull();
  expect(recommendPipeline([acp, { ...claude, active: 2 }]).roles).toEqual({
    planner: 'claude',
    generator: 'acp',
    evaluator: 'claude',
  });
});
