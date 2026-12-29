import { join } from 'node:path';
import {
  type ArenaPlan,
  type ArenaStart,
  type Run,
  type Thread,
  ViberError,
} from '@viber-desktop/contracts';
import { type DecisionOutput, decideArchiveThread, decideStartThread } from '@viber-desktop/core';
import { projectState } from '@viber-desktop/git';
import type { RpcRouterDeps } from './rpc-router.js';
import { requireTrust } from './trust.js';

function projectFor(ctx: RpcRouterDeps, projectId: string, live: boolean) {
  const project = ctx.storage.getProject(projectId);
  if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Project unavailable');
  if (live) requireTrust(project.rootPath, ctx.storage.trustedFingerprint(project.id));
  return project;
}
export async function planArena(ctx: RpcRouterDeps, p: ArenaPlan) {
  projectFor(ctx, p.projectId, p.provider !== 'mock');
  ctx.adapterHost.getAdapter(p.provider);
  const id = ctx.orchestratorDeps.createId('thr');
  const { decision, thread } = decideStartThread(
    ctx.adapterHost.buildStateView(),
    {
      projectId: p.projectId,
      threadId: id,
      provider: p.provider,
      workspaceMode: 'worktree',
      workspacePath: join(ctx.worktreesDir, p.projectId, id),
      branch: 'viber-desktop/' + id,
      role: 'planner',
      origin: 'arena',
      policy: 'read_only',
      network: 'off',
      title: 'Plan · ' + p.goal.slice(0, 80),
      input: {
        text:
          p.provider === 'mock'
            ? '#scenario:arena-plan'
            : 'Inspect this repository read-only. Split the goal into 2 to 4 independent work items, with disjoint file ownership and testable acceptance checks. Do not edit. Respond with JSON only {"tasks":["task including files and checks","..."]}. Each task must be self-contained and at most 2400 characters. Goal: ' +
              p.goal,
      },
    },
    ctx.orchestratorDeps,
  );
  await ctx.eventStore.commit(decision);
  return thread;
}
export async function startArena(ctx: RpcRouterDeps, p: ArenaStart) {
  const live = p.contenders.some((c) => c.provider !== 'mock');
  if (live && p.contenders.some((c) => c.provider === 'mock'))
    throw new ViberError('VALIDATION', 'Keep demo and live tasks separate');
  for (const c of p.contenders) ctx.adapterHost.getAdapter(c.provider);
  const project = projectFor(ctx, p.projectId, live);
  if (live && p.reservePercent) {
    for (const id of new Set(p.contenders.map((c) => c.provider))) {
      const capacity = await ctx.adapterHost
        .getAdapter(id)
        .capacity?.()
        .catch(() => undefined);
      const left = capacity?.remainingPercent;
      if (
        capacity?.authenticated !== true ||
        left == null ||
        !Number.isFinite(left) ||
        left <= p.reservePercent
      )
        throw new ViberError(
          'INVALID_STATE',
          `${id}: kota doğrulanamadı veya teslim payına ulaşıldı. Arena başlatılmadı.`,
        );
    }
  }
  // Everyone starts from the same files.
  const { baseRef } = await projectState(project.rootPath);
  projectFor(ctx, p.projectId, live);
  const deps = ctx.orchestratorDeps;
  const runId = deps.createId('run');
  const state = ctx.adapterHost.buildStateView();
  const batch: DecisionOutput = { events: [], outbox: [] };
  const ids = p.contenders.map((c, index) => {
    const threadId = deps.createId('thr');
    const task = p.tasks?.[index];
    const text = task
      ? 'Shared goal: ' +
        p.goal +
        '\nWork only on this assigned part. Preserve unrelated files. Report tests and touched paths.\n' +
        task
      : p.goal;
    const { decision } = decideStartThread(
      state,
      {
        projectId: p.projectId,
        threadId,
        runId,
        origin: 'arena',
        role: 'contender',
        provider: c.provider,
        model: c.model,
        workspaceMode: 'worktree',
        workspacePath: join(ctx.worktreesDir, p.projectId, threadId),
        branch: 'viber-desktop/' + threadId,
        baseRef,
        policy: 'supervised',
        network: 'off',
        title: index + 1 + ' · ' + (task ?? p.goal).slice(0, 80),
        input: { text },
      },
      deps,
    );
    batch.events.push(...decision.events);
    batch.outbox.push(...decision.outbox);
    return threadId;
  });
  const ts = deps.now();
  const run: Run = {
    id: runId,
    kind: 'arena',
    projectId: p.projectId,
    state: p.tasks ? 'parallel' : 'comparing',
    createdAt: ts,
    updatedAt: ts,
    config: p,
    data: { ids, baseRef },
  };
  batch.events.push({ streamId: run.id, ts, body: { type: 'run.updated', payload: run } });
  await ctx.eventStore.commit(batch);
  return run;
}
export async function pickArena(ctx: RpcRouterDeps, id: string, winner: Thread['id']) {
  const run = ctx.storage.listPipelines('arena').find((r) => r.id === id);
  if (run?.state !== 'comparing' || !Array.isArray(run.data.ids) || !run.data.ids.includes(winner))
    throw new ViberError('INVALID_STATE', 'No open comparison');
  const state = ctx.adapterHost.buildStateView();
  const batch: DecisionOutput = { events: [], outbox: [] };
  for (const threadId of run.data.ids) {
    const thread = state.threads.find((t) => t.id === threadId);
    if (
      !thread ||
      thread.runId !== run.id ||
      thread.archivedAt ||
      thread.role !== 'contender' ||
      !['idle', 'error', 'interrupted'].includes(thread.status) ||
      (threadId === winner && thread.status !== 'idle') ||
      state.threads.some(
        (t) =>
          t.workspace.path === thread.workspace.path &&
          ['preparing', 'running', 'awaiting_approval'].includes(t.status),
      )
    )
      throw new ViberError('INVALID_STATE', 'Finish all contenders and choose a successful thread');
    if (threadId !== winner)
      batch.events.push(
        ...decideArchiveThread(state, { threadId, archived: true }, ctx.orchestratorDeps).events,
      );
  }
  const ts = ctx.orchestratorDeps.now();
  const selected = { ...run, updatedAt: ts, state: 'selected', data: { ...run.data, winner } };
  batch.events.push({ streamId: run.id, ts, body: { type: 'run.updated', payload: selected } });
  await ctx.eventStore.commit(batch);
  return selected;
}
