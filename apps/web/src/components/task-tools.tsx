import type { Checkpoint, Thread } from '@viber-desktop/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { rpcClient, useAppStore } from '../store/app-store';
export function TaskTools({ thread }: { thread: Thread }) {
  const { t } = useTranslation();
  const [git, setGit] = useState('');
  const [points, setPoints] = useState<Checkpoint[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [revision, refresh] = useState(0);
  const { id: threadId, status } = thread;
  const archived = status === 'archived';
  const worktree = thread.workspace.mode === 'worktree';
  const ready = ['idle', 'interrupted', 'error'].includes(status);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload on manual snapshots and thread changes.
  useEffect(() => {
    if (!worktree) return;
    let current = true;
    void rpcClient
      .call<Checkpoint[]>('checkpoint.list', { threadId })
      .then((p) => {
        if (current) setPoints(p.sort((a, b) => b.createdAt - a.createdAt));
      })
      .catch((e) => {
        if (current) setError(messageOf(e));
      });
    return () => {
      current = false;
    };
  }, [threadId, worktree, revision, thread.updatedAt]);
  async function act(method: string, extra = {}) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await rpcClient.call(method, { threadId, ...extra });
      refresh((n) => n + 1);
      if (method === 'thread.archive' || method === 'thread.unarchive')
        useAppStore
          .getState()
          .setSidebarFilter(method === 'thread.archive' ? 'archived' : 'active');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="tools">
      <button
        type="button"
        onClick={() =>
          void rpcClient
            .call<string>('git.status', { projectId: thread.projectId, threadId })
            .then(setGit)
            .catch((e) => setError(messageOf(e)))
        }
      >
        {t('desk.status')}
      </button>
      {git && <pre className="overflow-auto">{git}</pre>}
      <div className="flex gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const title = window.prompt(t('desk.rename'), thread.title)?.trim();
            if (title) void act('thread.rename', { title });
          }}
        >
          {t('desk.rename')}
        </button>
        {ready && !thread.runId && !thread.role && (
          <button
            type="button"
            disabled={busy}
            title={t('desk.forkHint')}
            onClick={() => {
              setBusy(true);
              void rpcClient
                .call<Thread>('thread.fork', { threadId })
                .then((copy) => useAppStore.getState().selectThread(copy.id))
                .catch((e) => setError(messageOf(e)))
                .finally(() => setBusy(false));
            }}
          >
            {t('desk.fork')}
          </button>
        )}
        {!thread.runId && (
          <button
            type="button"
            disabled={busy || (!ready && !archived)}
            onClick={() => void act(archived ? 'thread.unarchive' : 'thread.archive')}
          >
            {t(archived ? 'desk.restore' : 'desk.archive')}
          </button>
        )}
      </div>
      {worktree && (
        <>
          <h3>{t('desk.checkpoints')}</h3>
          {ready && !thread.runId && (
            <button type="button" disabled={busy} onClick={() => void act('checkpoint.create')}>
              {t('desk.snapshot')}
            </button>
          )}
          {points.map((p) => (
            <div key={p.id} className="flex justify-between gap-2">
              <span title={p.commitSha}>
                {t('desk.' + p.kind)} · {new Date(p.createdAt).toLocaleString()}
              </span>
              {ready && !thread.runId && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (confirm(t('desk.warn')))
                      void act('checkpoint.restore', { checkpointId: p.id });
                  }}
                >
                  {t('desk.undo')}
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
