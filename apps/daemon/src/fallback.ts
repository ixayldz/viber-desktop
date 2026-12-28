import { type ProviderId, QUOTA_EXHAUSTED, type Thread } from '@viber-desktop/contracts';
import { decideConfigureThread, decideStartTurn } from '@viber-desktop/core';
import type { RpcRouterDeps } from './rpc-router.js';
import { readSettings } from './settings.js';

const names: Record<ProviderId, string> = {
  codex: 'Codex',
  claude: 'Claude',
  acp: 'Gemini',
  mock: 'Demo',
};
// Lets the next model of the person's list go on when the quota of one is used up.
export class Fallback {
  // The request a task is working on: who has tried it, and the turn that this class started.
  private readonly tries = new Map<string, { turnId?: string; providers: Set<ProviderId> }>();
  constructor(
    private readonly ctx: Pick<
      RpcRouterDeps,
      'homeDir' | 'storage' | 'adapterHost' | 'eventStore' | 'orchestratorDeps'
    >,
  ) {}
  async next(thread: Thread): Promise<ProviderId | undefined> {
    const { homeDir, storage, adapterHost, eventStore, orchestratorDeps } = this.ctx;
    const turn = storage.listTurns(thread.id).at(-1);
    // Leads replace their workers themselves, and pipelines have fixed roles.
    if (turn?.status !== 'failed' || turn.error !== QUOTA_EXHAUSTED || thread.role || thread.runId)
      return undefined;
    const known = this.tries.get(thread.id);
    const providers = known?.turnId === turn.id ? known.providers : new Set<ProviderId>();
    providers.add(thread.provider);
    this.tries.set(thread.id, { providers });
    for (const provider of readSettings(homeDir).fallback) {
      if (providers.has(provider) || (provider === 'acp' && thread.policy === 'read_only'))
        continue;
      const adapter = adapterHost.listAdapters().find((a) => a.id === provider);
      const capacity = await adapter?.capacity?.().catch(() => undefined);
      if (!adapter || capacity?.authenticated === false || capacity?.remainingPercent === 0)
        continue;
      // The person may have acted while the account was checked.
      if (storage.getThread(thread.id)?.status !== 'error') return undefined;
      await adapterHost.note(
        thread,
        turn.id,
        'info',
        `${names[thread.provider]} kotası doldu. ${names[provider]} ile devam ediliyor.`,
      );
      await eventStore.commit(
        decideConfigureThread(
          adapterHost.buildStateView(),
          { threadId: thread.id, provider, model: null, reasoningEffort: null },
          orchestratorDeps,
        ),
      );
      const { decision, turn: started } = decideStartTurn(
        adapterHost.buildStateView(thread.id),
        { threadId: thread.id, input: turn.input },
        orchestratorDeps,
      );
      this.tries.set(thread.id, { turnId: started.id, providers });
      await eventStore.commit(decision);
      return provider;
    }
    return undefined;
  }
}
