import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Thread } from '@viber-desktop/contracts';
import type { SqliteCoreStorage } from '@viber-desktop/db';
import { createWorktree, removeDraft, workspaceTree } from '@viber-desktop/git';
import type { AdapterHost } from './adapter-host.js';

const IDLE_MS = 10 * 60_000;
type Base = Awaited<ReturnType<typeof createWorktree>>;
interface Draft {
  thread: Thread;
  root: string;
  // The state of the project its copy was made from. Nothing when there is no copy.
  base: Promise<Base | undefined>;
  timer?: NodeJS.Timeout;
}
interface Leftover {
  root: string;
  thread: Thread;
}
// The person begins to write a new task. Its copy of the project and its model are made ready
// before the message is sent. There is one such draft at a time, and nobody sees it.
export class Drafts {
  private current?: Draft;
  private readonly taken = new Map<string, Draft>();
  private readonly ending = new Set<Promise<void>>();
  private closed = false;
  constructor(
    private readonly storage: Pick<SqliteCoreStorage, 'getThread'>,
    private readonly adapterHost: AdapterHost,
    // Names the draft on disk, so that a crash leaves nothing behind.
    private readonly record: string,
  ) {}

  // What a draft was made for. The rest can still change without starting over.
  private fits(draft: Draft | undefined, projectId: string, mode: string) {
    return draft?.thread.projectId === projectId && draft.thread.workspace.mode === mode;
  }
  async prepare(next: Thread, root: string, planOnly: boolean) {
    if (this.closed) return;
    let draft = this.current;
    if (draft && this.fits(draft, next.projectId, next.workspace.mode)) {
      const { id, workspace } = draft.thread;
      draft.thread = { ...next, id, workspace };
    } else {
      void this.drop();
      draft = { thread: next, root, base: Promise.resolve(undefined) };
      if (next.workspace.mode === 'worktree') {
        writeFileSync(this.record, JSON.stringify({ root, thread: next } satisfies Leftover));
        draft.base = createWorktree(root, next).catch(() => undefined);
      }
      this.current = draft;
    }
    clearTimeout(draft.timer);
    draft.timer = setTimeout(() => {
      if (this.current === draft) void this.drop();
    }, IDLE_MS);
    draft.timer.unref();
    const { thread } = draft;
    const base = await draft.base;
    if (thread.workspace.mode === 'worktree' && !base) return;
    // The first snapshot reads every file. Afterwards Git knows them.
    if (base) void workspaceTree(thread.workspace.path).catch(() => {});
    if (this.current === draft && !this.closed) await this.adapterHost.warmDraft(thread, planOnly);
  }
  // The number of the draft for a task that is about to start.
  ready(projectId: string, mode: string): Thread['id'] | undefined {
    const draft = this.current;
    return this.fits(draft, projectId, mode) ? draft?.thread.id : undefined;
  }
  // The task now has that number, and with it all that is ready.
  take() {
    const draft = this.current;
    if (!draft) return;
    clearTimeout(draft.timer);
    this.current = undefined;
    if (draft.thread.workspace.mode === 'worktree') this.taken.set(draft.thread.id, draft);
  }
  // Resolves once the copy of a task is there, if a draft made one.
  async copyOf(threadId: string) {
    const draft = this.taken.get(threadId);
    this.taken.delete(threadId);
    const base = await draft?.base;
    if (draft && !this.current) rmSync(this.record, { force: true });
    return base;
  }
  private drop() {
    const draft = this.current;
    this.current = undefined;
    if (!draft) return Promise.resolve();
    clearTimeout(draft.timer);
    const work = (async () => {
      const base = await draft.base;
      await this.adapterHost.discardDraft(draft.thread.id);
      if (base) await this.clear(draft);
    })().catch(() => {});
    this.ending.add(work);
    return work.finally(() => this.ending.delete(work));
  }
  private async clear({ root, thread }: Leftover) {
    if (this.storage.getThread(thread.id)) return;
    await removeDraft(root, thread);
    if (!this.current) rmSync(this.record, { force: true });
  }
  // After a crash the copy of the last draft is still there.
  async recover() {
    if (!existsSync(this.record)) return;
    try {
      await this.clear(JSON.parse(readFileSync(this.record, 'utf8')) as Leftover);
    } catch {
      rmSync(this.record, { force: true });
    }
  }
  async close() {
    this.closed = true;
    void this.drop();
    await Promise.all(this.ending);
  }
}
