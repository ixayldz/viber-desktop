import { createIdFactory } from '@viber-desktop/contracts';
import { describe, expect, it } from 'vitest';
import {
  decideAddProject,
  decideCompleteTurn,
  decideRecoverOnStartup,
  decideStartThread,
  decideStartTurn,
  decideSteerOrQueue,
  type OrchestratorStateView,
} from '../src/index.js';

function emptyState(): OrchestratorStateView {
  return {
    projects: [],
    threads: [],
    turnsByThread: {},
    itemsByThread: {},
    queuedByThread: {},
  };
}

describe('orchestrator pure decide functions', () => {
  it('adds project, starts local thread, completes turn, and drains queue', () => {
    let time = 1_700_000_000_000;
    const now = () => {
      time += 100;
      return time;
    };
    const deps = { now, createId: createIdFactory(now) };

    const state = emptyState();
    const addRes = decideAddProject(state, { rootPath: '/repo/demo' }, deps);
    const event = addRes.events[0]?.body;
    const project = event?.type === 'project.added' ? event.payload : undefined;
    expect(addRes.events[0]?.body.type).toBe('project.added');
    if (!project || addRes.events[0]?.body.type !== 'project.added') {
      throw new Error('Expected project.added');
    }
    state.projects.push(project);

    const {
      decision: startDec,
      thread,
      turn,
    } = decideStartThread(
      state,
      {
        projectId: project.id,
        provider: 'mock',
        workspaceMode: 'local',
        workspacePath: project.rootPath,
        input: { text: 'İlk mesaj' },
      },
      deps,
    );
    expect(thread.status).toBe('running');
    expect(startDec.outbox[0]?.kind).toBe('adapter.startAndRunTurn');

    state.threads.push(thread);
    state.turnsByThread[thread.id] = [turn];
    state.itemsByThread[thread.id] = [];

    // Concurrent local thread on same path must fail
    expect(() =>
      decideStartThread(
        state,
        {
          projectId: project.id,
          provider: 'mock',
          workspaceMode: 'local',
          workspacePath: project.rootPath,
          input: { text: 'Çakışan' },
        },
        deps,
      ),
    ).toThrow();

    // Queue when steer is unsupported
    const queueRes = decideSteerOrQueue(
      state,
      {
        threadId: thread.id,
        input: { text: 'Kuyruk mesajı' },
        supportsSteer: false,
      },
      deps,
    );
    expect(queueRes.steered).toBe(false);
    state.queuedByThread[thread.id] = [{ text: 'Kuyruk mesajı' }];

    // Completing turn should automatically pop queue and schedule adapter.runTurn
    const completeDec = decideCompleteTurn(
      state,
      {
        threadId: thread.id,
        turnId: turn.id,
        status: 'completed',
        usage: { inputTokens: 10, outputTokens: 20 },
      },
      deps,
    );
    expect(completeDec.events.some((e) => e.body.type === 'queue.updated')).toBe(true);
    expect(completeDec.outbox[0]?.kind).toBe('adapter.runTurn');

    // Startup recovery marks running threads as interrupted
    const rec = decideRecoverOnStartup(state, deps);
    expect(rec.events.some((e) => e.body.type === 'thread.statusChanged')).toBe(true);

    // Next turn allowed when idle
    state.threads[0] = { ...thread, status: 'idle' };
    const nextTurn = decideStartTurn(
      state,
      { threadId: thread.id, input: { text: 'İkinci turn' } },
      deps,
    );
    expect(nextTurn.turn.seq).toBe(2);
  });
});
