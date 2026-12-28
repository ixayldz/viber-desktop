import { join } from 'node:path';
import { type DomainEventBody, type Thread, ViberError } from '@viber-desktop/contracts';
import { checkpoint, createWorktree, mergeSnapshot } from '@viber-desktop/git';
import type { RpcRouterDeps } from './rpc-router.js';
import { copyFiles } from './uploads.js';

// Copies a conversation together with its files, so that another idea or another model can go on
// from the same point. The provider has no session for the copy yet, so its first message comes
// with the record of the conversation.
export async function forkThread(
  ctx: Pick<RpcRouterDeps, 'storage' | 'eventStore' | 'orchestratorDeps' | 'worktreesDir'>,
  source: Thread,
  beforeTurnId?: string,
): Promise<Thread> {
  const { storage, eventStore, orchestratorDeps: deps, worktreesDir } = ctx;
  const project = storage.getProject(source.projectId);
  if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Project unavailable');
  if (source.role || source.runId || source.workspace.setupPending)
    throw new ViberError('INVALID_STATE', 'This task cannot be copied');
  const turns = storage.listTurns(source.id);
  const end = beforeTurnId ? turns.findIndex((turn) => turn.id === beforeTurnId) : turns.length;
  if (end < 0) throw new ViberError('NOT_FOUND', 'Message not found');
  const later = new Set<string>(turns.slice(end).map((turn) => turn.id));
  const id = deps.createId('thr');
  const ts = deps.now();
  const { providerSessionId: _, archivedAt: __, ...rest } = source;
  const copy: Thread = {
    ...rest,
    id,
    origin: 'fork',
    parentId: undefined,
    title: `${source.title} (2)`,
    status: 'idle',
    usage: {},
    createdAt: ts,
    updatedAt: ts,
  };
  const { baseRef, mode } = source.workspace;
  if (mode === 'worktree') {
    if (!baseRef) throw new ViberError('INVALID_STATE', 'This task has no base commit');
    // The files as they were before that message, or as they are now.
    const files =
      turns[end]?.checkpointBefore ?? (await checkpoint(source, undefined, 'manual', ts)).commitSha;
    copy.workspace = {
      ...source.workspace,
      path: join(worktreesDir, project.id, id),
      branch: `viber-desktop/${id}`,
      // Dependencies are not part of the snapshot. They are installed before the next message.
      setupPending: true,
    };
    await createWorktree(project.rootPath, copy);
    await mergeSnapshot(copy, baseRef, files, ts);
    copyFiles(source.workspace.path, copy.workspace.path);
  }
  const items = storage
    .listItems(source.id)
    .filter((i) => !later.has(i.turnId))
    .filter((i) => i.status !== 'started' && (i.type !== 'approval' || i.outcome))
    .map((i) => ({ ...i, id: deps.createId('itm'), threadId: id }));
  const bodies: DomainEventBody[] = [
    { type: 'thread.created', payload: copy },
    ...items.map((payload) => ({ type: 'item.completed' as const, payload })),
  ];
  await eventStore.commit({
    events: bodies.map((body) => ({ streamId: id, ts, body })),
    outbox: [],
  });
  return copy;
}
