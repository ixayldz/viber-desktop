import type { MemoryStatus, MemorySuggestion } from '@dumen/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { rpcClient } from '../store/app-store';

export function ProjectMemory({ projectId }: { projectId: string | null }) {
  const { t } = useTranslation();
  const [notes, setNotes] = useState<MemorySuggestion[]>([]);
  const [status, setStatus] = useState<MemoryStatus>();
  const [document, setDocument] = useState<'project' | 'conventions'>('project');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const dirty = !!status && draft !== status[document];
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload explicitly refreshes files changed outside the editor.
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    setBusy(true);
    setError('');
    setStatus(undefined);
    setNotes([]);
    void Promise.all([
      rpcClient.call<MemoryStatus>('memory.status', { projectId }),
      rpcClient.call<MemorySuggestion[]>('memory.proposals.list', { projectId }),
    ])
      .then(([s, list]) => {
        if (active) {
          setNotes(list);
          setStatus(s);
          setDraft(s[document]);
          setNotice('');
        }
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, document, reload]);
  async function resolve(id: string, action: 'accept' | 'reject') {
    if (!status || busy || dirty) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = await rpcClient.call<MemoryStatus>('memory.proposals.' + action, {
        projectId,
        id,
        revision: status.revision,
        document,
      });
      setNotes((all) => all.filter((n) => n.id !== id));
      setStatus(next);
      setDraft(next[document]);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function submit(action: 'save' | 'compile') {
    if (!status || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await rpcClient.call<MemoryStatus>('memory.' + action, {
        projectId,
        revision: status.revision,
        ...(action === 'save' ? { document, text: draft } : {}),
      });
      setStatus(result);
      setDraft(result[document]);
      setNotice(t('memory.' + action + 'Done'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="flex-1 overflow-auto p-6 text-sm">
      <div className="mx-auto max-w-3xl space-y-5">
        <h1 className="text-lg font-semibold">{t('memory.title')}</h1>
        <p className="text-zinc-400">{t(projectId ? 'memory.help' : 'memory.choose')}</p>
        {projectId && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              {(['project', 'conventions'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={busy || dirty}
                  className={document === d ? 'rounded bg-zinc-700 px-3 py-2' : 'text-zinc-400'}
                  onClick={() => setDocument(d)}
                >
                  {t('memory.' + d)}
                </button>
              ))}
              <button
                type="button"
                className="ml-auto text-blue-300"
                disabled={busy}
                onClick={() => {
                  if (!dirty || window.confirm(t('memory.discard'))) setReload((r) => r + 1);
                }}
              >
                {t('memory.refresh')}
              </button>
            </div>
            {status && (
              <>
                {notes.length > 0 && (
                  <section className="space-y-3">
                    <h2>
                      {t('memory.proposals')} ({notes.length})
                    </h2>
                    {notes.map((n) => (
                      <article
                        key={n.id}
                        className="space-y-2 break-words rounded border border-zinc-700 p-3"
                      >
                        <p>{n.text}</p>
                        <p className="text-xs text-zinc-400">
                          {n.justification} · {n.threadId}
                        </p>
                        <button
                          type="button"
                          data-testid="proposal-accept"
                          className="mr-4 text-blue-300 disabled:opacity-40"
                          disabled={busy || dirty}
                          onClick={() => void resolve(n.id, 'accept')}
                        >
                          {t('memory.accept')} · {t('memory.' + document)}
                        </button>
                        <button
                          type="button"
                          disabled={busy || dirty}
                          onClick={() => void resolve(n.id, 'reject')}
                        >
                          {t('memory.reject')}
                        </button>
                      </article>
                    ))}
                  </section>
                )}
                <label className="block space-y-2 font-mono text-xs text-zinc-400">
                  .dumen/memory/{document}.md
                  <textarea
                    data-testid="memory-input"
                    disabled={busy}
                    spellCheck={false}
                    rows={14}
                    maxLength={12000}
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      setNotice('');
                    }}
                    className="mt-2 block w-full rounded-lg border border-zinc-800 bg-zinc-900 p-4 text-sm text-zinc-100"
                  />
                </label>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-zinc-400">
                    {status.bytes} / 12288 B · {t(dirty ? 'memory.dirty' : 'memory.saved')}
                  </span>
                  <button
                    type="button"
                    disabled={!dirty || busy}
                    onClick={() => void submit('save')}
                    className="rounded-lg bg-blue-600 px-4 py-2 disabled:opacity-40"
                  >
                    {t('memory.save')}
                  </button>
                </div>
                <section className="space-y-3 rounded-lg border border-zinc-800 p-4">
                  <h2 className="font-medium">AGENTS.md · CLAUDE.md</h2>
                  <p className="text-xs text-zinc-400">{t('memory.export')}</p>
                  {status.drift.length > 0 ? (
                    <p className="text-amber-300">
                      {t('memory.drift')} {status.drift.join(', ')}
                    </p>
                  ) : status.pending.length ? (
                    <button
                      type="button"
                      data-testid="memory-compile"
                      disabled={busy || dirty}
                      className="text-blue-300 disabled:opacity-40"
                      onClick={() => void submit('compile')}
                    >
                      {t('memory.compile')} · {status.pending.join(', ')}
                    </button>
                  ) : (
                    <p className="text-emerald-300">{t('memory.synced')}</p>
                  )}
                </section>
              </>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-red-300">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-emerald-300">
            {notice}
          </p>
        )}
      </div>
    </main>
  );
}
