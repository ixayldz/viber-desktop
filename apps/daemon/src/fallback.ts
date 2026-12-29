import { type ProviderId, QUOTA_EXHAUSTED, type Thread } from '@viber-desktop/contracts';
import { decideConfigureThread, decideStartTurn } from '@viber-desktop/core';
import type { RpcRouterDeps } from './rpc-router.js';
import { usesSandbox } from './sandbox.js';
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
    if (thread.provider === 'mock' || thread.team?.length || thread.origin !== 'user')
      return undefined;
    const known = this.tries.get(thread.id);
    const providers = known?.turnId === turn.id ? known.providers : new Set<ProviderId>();
    providers.add(thread.provider);
    this.tries.delete(thread.id);
    const granted = () => readSettings(homeDir).projectFallback?.[thread.projectId] ?? [];
    // A command may have taken effect even if the provider never returned its result.
    if (
      storage
        .listItems(thread.id)
        .some(
          (i) =>
            i.turnId === turn.id &&
            ['command', 'tool_call', 'file_change', 'approval', 'subagent'].includes(i.type),
        )
    )
      return undefined;
    for (const provider of granted()) {
      if (providers.has(provider) || (provider === 'acp' && thread.policy === 'read_only'))
        continue;
      const adapter = adapterHost.listAdapters().find((a) => a.id === provider);
      if (!adapter) continue;
      const source = adapterHost.getAdapter(thread.provider);
      if (
        source.capabilities().enforcesSandbox &&
        !adapter.capabilities().enforcesSandbox &&
        !(usesSandbox(thread) && (await adapterHost.sandboxes?.isReady()))
      )
        continue;
      const capacity = await adapter?.capacity?.().catch(() => undefined);
      if (
        (adapter.capacity && !capacity) ||
        capacity?.authenticated === false ||
        capacity?.remainingPercent === 0
      )
        continue;
      // The person may have acted while the account was checked.
      const unchanged = () => {
        const current = storage.getThread(thread.id);
        return (
          current?.status === 'error' &&
          current.provider === thread.provider &&
          current.policy === thread.policy &&
          current.network === thread.network &&
          storage.listTurns(thread.id).at(-1)?.id === turn.id &&
          granted().includes(provider)
        );
      };
      if (!unchanged()) return undefined;
      await adapterHost.note(
        thread,
        turn.id,
        'info',
        `${names[thread.provider]} kotası doldu. ${names[provider]} ile devam ediliyor.`,
      );
      if (!unchanged()) return undefined;
      const state = adapterHost.buildStateView(thread.id);
      const change = decideConfigureThread(
        state,
        { threadId: thread.id, provider, model: null, reasoningEffort: null },
        orchestratorDeps,
      );
      const update = change.events[0]?.body;
      if (update?.type !== 'thread.updated') return undefined;
      const { decision, turn: started } = decideStartTurn(
        { ...state, threads: state.threads.map((t) => (t.id === thread.id ? update.payload : t)) },
        { threadId: thread.id, input: turn.input },
        orchestratorDeps,
      );
      this.tries.set(thread.id, { turnId: started.id, providers });
      await eventStore.commit({
        events: [...change.events, ...decision.events],
        outbox: [...change.outbox, ...decision.outbox],
      });
      return provider;
    }
    return undefined;
  }
}
