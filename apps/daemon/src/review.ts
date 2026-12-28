import {
  type ReviewSend,
  type ReviewStart,
  type Thread,
  ViberError,
} from '@viber-desktop/contracts';
import {
  decideStartThread,
  decideStartTurn,
  type OrchestratorDeps,
  type PendingDomainEvent,
} from '@viber-desktop/core';
import type { SqliteCoreStorage } from '@viber-desktop/db';
import { reviewFindings, reviewMessage, reviewPrompt } from '@viber-desktop/verify';
import type { RpcRouterDeps } from './rpc-router.js';
import { requireTrust } from './trust.js';

export function reviewEvents(
  storage: SqliteCoreStorage,
  reviewer: Thread,
  turnId: string,
  deps: OrchestratorDeps,
): PendingDomainEvent[] {
  if (!reviewer.parentId) throw Error('Missing review source');
  const source = reviewer.parentId;
  const ref = storage.listTurns(source).at(-1)?.id;
  const message = storage
    .listItems(reviewer.id)
    .reverse()
    .find((i) => i.turnId === turnId && i.type === 'agent_message' && i.status === 'completed');
  if (!ref || message?.type !== 'agent_message') throw Error('Incomplete review');
  return reviewFindings(message.text).map((f) => {
    const ts = deps.now();
    return {
      streamId: source,
      ts,
      body: {
        type: 'comment.created',
        payload: {
          id: deps.createId('cmt'),
          threadId: source,
          targetType: 'diff',
          targetRef: ref,
          path: f.path,
          startLine: f.line,
          endLine: f.line,
          body: f.body,
          severity: f.severity,
          author: `reviewer:${reviewer.provider}`,
          status: 'draft',
          createdAt: ts,
        },
      },
    };
  });
}
// Comments on a diff also work in the project folder. A reviewer needs a worktree with a base.
function sourceThread(ctx: RpcRouterDeps, id: string, review = true) {
  const source = ctx.storage.getThread(id);
  if (
    !source ||
    source.role === 'reviewer' ||
    source.status !== 'idle' ||
    (review && (source.workspace.mode !== 'worktree' || !source.workspace.baseRef))
  )
    throw new ViberError('INVALID_STATE', 'Select an idle worktree with a pinned base');
  const project = ctx.storage.getProject(source.projectId);
  if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Project unavailable');
  if (source.provider !== 'mock')
    requireTrust(
      source.workspace.path,
      ctx.storage.trustedFingerprint(project.id),
      project.rootPath,
    );
  return source;
}
export async function startReview(ctx: RpcRouterDeps, p: ReviewStart) {
  const source = sourceThread(ctx, p.threadId);
  const provider =
    p.provider ??
    (source.provider === 'mock' ? 'mock' : source.provider === 'claude' ? 'codex' : 'claude');
  if ((provider === 'mock') !== (source.provider === 'mock'))
    throw new ViberError('POLICY_DENIED', 'Keep mock and live reviews separate');
  ctx.adapterHost.getAdapter(provider);
  const ws = source.workspace;
  const { decision, thread } = decideStartThread(
    ctx.adapterHost.buildStateView(),
    {
      projectId: source.projectId,
      provider,
      model: p.model,
      role: 'reviewer',
      parentId: source.id,
      workspaceMode: 'worktree',
      workspacePath: ws.path,
      branch: ws.branch,
      baseRef: ws.baseRef,
      existingWorkspace: true,
      policy: 'read_only',
      network: 'off',
      title: 'Review · ' + source.title.slice(0, 80),
      input: {
        text: provider === 'mock' ? '#scenario:review' : reviewPrompt(ws.baseRef ?? 'HEAD'),
      },
    },
    ctx.orchestratorDeps,
  );
  await ctx.eventStore.commit(decision);
  return thread;
}
export async function sendReview(ctx: RpcRouterDeps, p: ReviewSend) {
  const source = sourceThread(ctx, p.threadId, false);
  const ref = ctx.storage.listTurns(source.id).at(-1)?.id;
  const comments = ctx.storage
    .listComments(source.id)
    .filter(
      (c) =>
        p.commentIds.includes(c.id) &&
        (c.author === 'user' || c.author.startsWith('reviewer:')) &&
        c.status === 'draft' &&
        c.targetRef === ref,
    );
  if (comments.length !== p.commentIds.length)
    throw new ViberError('INVALID_STATE', 'Stale or unknown review findings');
  if (source.policy === 'read_only')
    throw new ViberError('POLICY_DENIED', 'This thread is read-only');
  const { decision, turn } = decideStartTurn(
    ctx.adapterHost.buildStateView(source.id),
    { threadId: source.id, input: { text: reviewMessage(comments, p.extraText) } },
    ctx.orchestratorDeps,
  );
  for (const comment of comments)
    decision.events.push({
      streamId: source.id,
      ts: ctx.orchestratorDeps.now(),
      body: { type: 'comment.updated', payload: { ...comment, status: 'sent' } },
    });
  await ctx.eventStore.commit(decision);
  return turn;
}
