import type { Checkpoint, Comment, Thread, WorkspaceDiff } from '@viber-desktop/contracts';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { rpcClient, useAppStore } from '../store/app-store';
import { CrossReview } from './cross-review';
import { DiffView, type LineNote } from './diff-view';
import { PublishBar } from './publish-bar';

export function Changes({ thread }: { thread: Thread }) {
  const { t } = useTranslation();
  const [scope, choose] = useState('uncommitted'),
    [points, setPoints] = useState<Checkpoint[]>([]),
    [from, setFrom] = useState(''),
    [to, setTo] = useState('');
  const [review, setReview] = useState<WorkspaceDiff>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notes, setNotes] = useState(0),
    [drafts, setDrafts] = useState<Comment[]>([]),
    [revision, reload] = useState(0);
  const threadId = thread.id;
  const local = thread.workspace.mode === 'local';
  const lastTurn = useAppStore((s) => s.turnsByThread[threadId]?.at(-1)?.id);
  const ready = ['idle', 'interrupted', 'error'].includes(thread.status);
  const editable = scope === 'uncommitted' && review?.tree && !review.truncated;
  // biome-ignore lint/correctness/useExhaustiveDependencies: snapshots change after each turn and on explicit refresh.
  useEffect(() => {
    let active = true;
    setError('');
    async function read() {
      if (scope === 'range') {
        const list = await rpcClient.call<Checkpoint[]>('checkpoint.list', { threadId });
        if (!active) return;
        setPoints(list);
        if (!from || !to) {
          setFrom(list[0]?.id ?? '');
          setTo(list.at(-1)?.id ?? '');
          return;
        }
      }
      const diff = await rpcClient.call<WorkspaceDiff>('diff.get', { threadId, scope, from, to });
      if (active) setReview(diff);
    }
    void read().catch((e) => {
      if (!active) return;
      setReview(undefined);
      setError(messageOf(e));
    });
    return () => {
      active = false;
    };
  }, [threadId, thread.updatedAt, thread.status, scope, from, to, revision]);
  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await run();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const revert = (path: string, hunk?: number) => {
    if (!review?.tree || !window.confirm(`${t('desk.confirmRevert')} ${path}`)) return;
    void act(async () => {
      await rpcClient.call(hunk === undefined ? 'diff.revertFile' : 'diff.revertHunk', {
        threadId,
        path,
        hunk,
        tree: review.tree,
        head: review.head,
      });
      reload((n) => n + 1);
    });
  };
  const comment = (note: LineNote) =>
    act(async () => {
      const target = { threadId, targetType: 'diff', targetRef: lastTurn };
      await rpcClient.call('comment.create', { ...target, ...note });
      setNotes((n) => n + 1);
    });
  const dismiss = (commentId: string) =>
    void act(async () => {
      await rpcClient.call('comment.delete', { threadId, commentId });
      setNotes((n) => n + 1);
    });
  return (
    <section className="changes">
      <div className="diff-tools">
        {!local && (
          <select
            aria-label={t('desk.scope')}
            value={scope}
            onChange={(e) => choose(e.target.value)}
          >
            {['uncommitted', 'turn', 'thread', 'range'].map((v) => (
              <option key={v} value={v}>
                {t('desk.' + v)}
              </option>
            ))}
          </select>
        )}
        {scope === 'range' &&
          [true, false].map((start) => (
            <select
              key={String(start)}
              aria-label={t(start ? 'desk.from' : 'desk.to')}
              value={start ? from : to}
              onChange={(e) => (start ? setFrom(e.target.value) : setTo(e.target.value))}
            >
              {points.map((p) => (
                <option key={p.id} value={p.id}>
                  {t('desk.' + p.kind)} · {new Date(p.createdAt).toLocaleTimeString()}
                </option>
              ))}
            </select>
          ))}
        <button
          type="button"
          aria-label={t('memory.refresh')}
          title={t('memory.refresh')}
          onClick={() => reload((n) => n + 1)}
        >
          <RefreshCw />
        </button>
      </div>
      {editable && review.patch && !thread.archivedAt && thread.role !== 'reviewer' && ready && (
        <PublishBar thread={thread} review={review} />
      )}
      {error && <p role="alert">{error}</p>}
      {review && !review.patch && <p className="muted">{t('rightPanel.emptyDiff')}</p>}
      {review?.patch && (
        <DiffView
          patch={review.patch}
          busy={busy}
          {...(editable && ready && !local && !thread.runId ? { revert } : {})}
          {...(thread.status === 'idle' && lastTurn && thread.role !== 'reviewer'
            ? { comment, dismiss }
            : {})}
          drafts={drafts}
        />
      )}
      {review?.truncated && <p className="muted">{t('diff.truncated')}</p>}
      {thread.role !== 'reviewer' && (
        <CrossReview source={thread} notes={notes} shown={setDrafts} />
      )}
    </section>
  );
}
