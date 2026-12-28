import type { Comment, Thread } from '@viber-desktop/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { confirmTrust } from '../lib/trust';
import { rpcClient, useAppStore } from '../store/app-store';

export function CrossReview({
  source,
  notes,
  shown,
}: {
  source: Thread;
  notes: number;
  shown?: (drafts: Comment[]) => void;
}) {
  const { t } = useTranslation();
  const threads = useAppStore((s) => s.threads);
  const reviewer = threads
    .filter((th) => th.parentId === source.id && th.role === 'reviewer')
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  const lastTurn = useAppStore((s) => s.turnsByThread[source.id]?.at(-1)?.id);
  const options = useAppStore((s) => s.providers)
    .filter(
      (p) =>
        p.installed &&
        p.authenticated === true &&
        p.provider !== 'acp' &&
        (source.provider === 'mock') === (p.provider === 'mock'),
    )
    .sort(
      (a, b) => Number(a.provider === source.provider) - Number(b.provider === source.provider),
    );
  const [choice, setChoice] = useState('');
  const provider = choice || options[0]?.provider;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [comments, setComments] = useState<Comment[]>([]);
  const [ids, setIds] = useState<string[]>([]);
  const threadId = source.id;
  const ready =
    source.status === 'idle' &&
    !busy &&
    !['running', 'preparing', 'awaiting_approval'].includes(reviewer?.status ?? '');
  const revision = `${reviewer?.id}-${reviewer?.status}-${lastTurn}-${notes}`;
  useEffect(() => {
    let active = true;
    setIds([]);
    if (revision)
      void rpcClient
        .call<Comment[]>('comment.list', { threadId })
        .then((rows) => {
          if (!active) return;
          setComments(rows);
          shown?.(rows.filter((c) => c.status === 'draft' && c.targetRef === lastTurn));
          // The person's own notes are meant to be sent. Findings of a reviewer need a decision.
          setIds(
            rows
              .filter(
                (c) => c.author === 'user' && c.status === 'draft' && c.targetRef === lastTurn,
              )
              .map((c) => c.id),
          );
        })
        .catch((e) => {
          if (active) setError(messageOf(e));
        });
    return () => {
      active = false;
    };
  }, [threadId, revision, lastTurn, shown]);
  async function submit(send: boolean) {
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      if (
        source.provider !== 'mock' &&
        !(await confirmTrust(source.projectId, t('composer.trust')))
      )
        return;
      if (send) {
        await rpcClient.call('review.send', { threadId, commentIds: ids });
        setIds([]);
      } else await rpcClient.call('review.cross', { threadId, provider });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function note(action: 'update' | 'delete', comment: Comment) {
    const body =
      action === 'delete' ? undefined : window.prompt(t('desk.body'), comment.body)?.trim();
    if (action !== 'delete' && !body) return;
    setBusy(true);
    setError('');
    try {
      await rpcClient.call('comment.' + action, { threadId, commentId: comment.id, body });
      const rows = await rpcClient.call<Comment[]>('comment.list', { threadId });
      setComments(rows);
      shown?.(rows.filter((c) => c.status === 'draft' && c.targetRef === lastTurn));
      setIds([]);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const drafts = comments.filter((c) => c.status === 'draft' && c.targetRef === lastTurn);
  return (
    <section className="space-y-3 border-t border-zinc-700 pt-4">
      <h3 className="font-medium text-zinc-100">{t('arena.review')}</h3>
      <div className="flex gap-2" hidden={source.workspace.mode !== 'worktree'}>
        <select
          className="min-w-0 flex-1 rounded bg-zinc-800 p-2"
          aria-label={t('arena.reviewer')}
          disabled={!ready}
          value={provider ?? ''}
          onChange={(e) => setChoice(e.target.value)}
        >
          {options.map((p) => (
            <option key={p.provider} value={p.provider}>
              {t('providerNames.' + p.provider)}
            </option>
          ))}
        </select>
        <button
          type="button"
          data-testid="cross-review"
          className="rounded bg-blue-600 px-3 py-2 disabled:opacity-40"
          disabled={!provider || !ready}
          onClick={() => void submit(false)}
        >
          {t('arena.inspect')}
        </button>
      </div>
      {reviewer && (
        <button
          type="button"
          className="text-blue-300"
          onClick={() => void useAppStore.getState().selectThread(reviewer.id)}
        >
          {t('arena.reviewer')} · {t('status.' + reviewer.status)} ↗
        </button>
      )}
      {drafts.map((c) => (
        <div key={c.id}>
          <label className="flex items-start gap-2 rounded bg-zinc-900 p-2">
            <input
              type="checkbox"
              data-testid="review-finding"
              checked={ids.includes(c.id)}
              onChange={(e) =>
                setIds(e.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id))
              }
            />
            <span className="break-all">
              <strong className="block text-amber-300">
                {c.severity && `${c.severity} · `}
                {c.path}:{c.startLine}
              </strong>
              {c.body}
            </span>
          </label>
          <div className="mt-1 flex gap-3 text-blue-300">
            {c.author === 'user' && (
              <button type="button" disabled={!ready} onClick={() => void note('update', c)}>
                {t('desk.edit')}
              </button>
            )}
            <button type="button" disabled={!ready} onClick={() => void note('delete', c)}>
              {t('desk.dismiss')}
            </button>
          </div>
        </div>
      ))}
      {!!drafts.length && source.policy !== 'read_only' && (
        <button
          type="button"
          data-testid="send-review"
          disabled={!ready || !ids.length}
          className="rounded bg-emerald-700 px-3 py-2 disabled:opacity-40"
          onClick={() => void submit(true)}
        >
          {t('arena.send')} ({ids.length})
        </button>
      )}
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}
