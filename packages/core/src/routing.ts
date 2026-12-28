import type { PipelineRecommendation, ProviderCapacity } from '@viber-desktop/contracts';

// Never route automatically to an unverified account or to the demo adapter.
export function recommendPipeline(providers: ProviderCapacity[]): PipelineRecommendation {
  const ready = providers.filter(
    (p) =>
      p.installed && p.authenticated === true && p.provider !== 'mock' && p.remainingPercent !== 0,
  );
  const constrained = (p: ProviderCapacity) =>
    Number(p.remainingPercent !== null && p.remainingPercent <= 10);
  function pick(role: 'planner' | 'generator' | 'evaluator', exclude?: string) {
    const prefer = role === 'generator' ? 'codex' : 'claude';
    return ready
      .filter((p) => p.provider !== 'acp' || role === 'generator')
      .sort(
        (a, b) =>
          constrained(a) - constrained(b) ||
          Number(a.provider === exclude) - Number(b.provider === exclude) ||
          a.active - b.active ||
          Number(b.provider === prefer) - Number(a.provider === prefer) ||
          a.provider.localeCompare(b.provider),
      )[0]?.provider;
  }
  const planner = pick('planner'),
    generator = pick('generator'),
    evaluator = pick('evaluator', generator);
  return {
    providers,
    roles: planner && generator && evaluator ? { planner, generator, evaluator } : null,
  };
}
