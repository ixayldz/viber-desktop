import type { UserInput } from '@viber-desktop/contracts';
import type { EffectWorker } from '@viber-desktop/core';
import type { AdapterHost } from './adapter-host.js';

export function registerEffectHandlers(
  worker: EffectWorker,
  adapterHost: AdapterHost,
  advance: (id: string) => Promise<void>,
): void {
  worker.onFailure(async (entry, error) => {
    if (
      entry.kind === 'workspace.prepareAndRun' ||
      entry.kind === 'adapter.runTurn' ||
      entry.kind === 'adapter.startAndRunTurn'
    ) {
      await adapterHost.failTurn(
        String(entry.payload.threadId),
        String(entry.payload.turnId),
        error,
      );
      await advance(String(entry.payload.threadId));
    }
  });
  const runTurnHandler = async (payload: Record<string, unknown>) => {
    const threadId = payload.threadId as string;
    const turnId = payload.turnId as string;
    const input = payload.input as UserInput;
    await adapterHost.runTurn(threadId, turnId, input);
    await advance(threadId);
  };

  worker.registerHandler('workspace.prepareAndRun', async (entry) => {
    const threadId = String(entry.payload.threadId);
    if (await adapterHost.prepareWorkspace(threadId, String(entry.payload.turnId)))
      await runTurnHandler(entry.payload);
    else await advance(threadId);
  });
  worker.registerHandler('adapter.startAndRunTurn', async (entry) => {
    await runTurnHandler(entry.payload);
  });

  worker.registerHandler('adapter.runTurn', async (entry) => {
    await runTurnHandler(entry.payload);
  });

  worker.registerHandler('adapter.steer', async (entry) => {
    const threadId = entry.payload.threadId as string;
    const input = entry.payload.input as UserInput;
    await adapterHost.steerTurn(threadId, entry.payload.turnId as string, input);
  });

  worker.registerHandler('adapter.interrupt', async (entry) => {
    const threadId = entry.payload.threadId as string;
    await adapterHost.interruptTurn(threadId, String(entry.payload.turnId));
  });
}
