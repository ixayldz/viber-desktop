import type {
  MemoryDocument,
  MemoryStatus,
  MemorySuggestion,
  ProviderId,
} from '@viber-desktop/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { rpcClient, useAppStore } from '../store/app-store';

const documents = ['project', 'conventions', 'knowledge'] as const;
const limits = { project: 12_000, conventions: 12_000, knowledge: 256_000 };

export function ProjectMemory({ projectId }: { projectId: string | null }) {
  const { t } = useTranslation();
  const [notes, setNotes] = useState<MemorySuggestion[]>([]);
  const [status, setStatus] = useState<MemoryStatus>();
  const [document, setDocument] = useState<MemoryDocument>('project');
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
  // A new note belongs to the ones that only fitting tasks get.
  const target = 'knowledge';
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
        document: target,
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
  async function review(line: string, action: 'confirm' | 'remove') {
    if (!status || busy || dirty) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = await rpcClient.call<MemoryStatus>('memory.reviewNote', {
        projectId,
        revision: status.revision,
        document,
        line,
        action,
      });
      setStatus(next);
      setDraft(next[document]);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const anchored = status?.notes.filter((n) => n.document === document) ?? [];
  const doubtful = anchored.filter((n) => n.state !== 'fresh');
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
              {documents.map((d) => (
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
                        <p>
                          {n.kind && (
                            <b className="mr-2 text-xs text-blue-300">
                              {t('memory.kinds.' + n.kind)}
                            </b>
                          )}
                          {n.text}
                        </p>
                        {n.replaces && (
                          <p className="text-xs text-zinc-400 line-through">{n.replaces}</p>
                        )}
                        <p className="text-xs text-zinc-400">
                          {n.source && `${t('providerNames.' + n.source, n.source)} · `}
                          {n.justification}
                          {n.anchor && (
                            <>
                              {' · '}
                              <code>{n.anchor}</code>
                            </>
                          )}
                        </p>
                        <button
                          type="button"
                          data-testid="proposal-accept"
                          className="mr-4 text-blue-300 disabled:opacity-40"
                          disabled={busy || dirty}
                          onClick={() => void resolve(n.id, 'accept')}
                        >
                          {t('memory.accept')}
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
                {doubtful.length > 0 && (
                  <section className="space-y-3" data-testid="doubtful-notes">
                    <h2>
                      {t('memory.doubtful')} ({doubtful.length})
                    </h2>
                    <p className="text-xs text-zinc-400">{t('memory.doubtfulHelp')}</p>
                    {doubtful.map((n) => (
                      <article
                        key={n.line}
                        className="space-y-2 break-words rounded border border-amber-500/40 p-3"
                      >
                        <p>{n.text}</p>
                        <p className="text-xs text-zinc-400">
                          <code>{n.symbol ? `${n.path}#${n.symbol}` : n.path}</code> ·{' '}
                          {t(`memory.${n.state}`)}
                        </p>
                        {n.state === 'changed' && (
                          <button
                            type="button"
                            data-testid="note-confirm"
                            className="mr-4 text-blue-300 disabled:opacity-40"
                            disabled={busy || dirty}
                            onClick={() => void review(n.line, 'confirm')}
                          >
                            {t('memory.confirm')}
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="note-remove"
                          disabled={busy || dirty}
                          onClick={() => void review(n.line, 'remove')}
                        >
                          {t('memory.remove')}
                        </button>
                      </article>
                    ))}
                  </section>
                )}
                {anchored.length > 0 && (
                  <p className="text-xs text-zinc-400">
                    {t('memory.anchored', { n: anchored.length - doubtful.length })}
                  </p>
                )}
                <p className="text-xs text-zinc-400">{t(`memory.${document}Hint`)}</p>
                <label className="block space-y-2 font-mono text-xs text-zinc-400">
                  .viber-desktop/memory/{document}.md
                  <textarea
                    data-testid="memory-input"
                    disabled={busy}
                    spellCheck={false}
                    rows={14}
                    maxLength={limits[document]}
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
                    {document !== 'knowledge' && `${status.bytes} / 12288 B · `}
                    {t(dirty ? 'memory.dirty' : 'memory.saved')}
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
        <OutsideAccess />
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

// Lets the programs of the providers use the notes on their own, also without Viber Desktop.
function OutsideAccess() {
  const { t } = useTranslation();
  const providers = useAppStore((s) => s.providers);
  const [connected, setConnected] = useState<ProviderId[]>();
  const [busy, setBusy] = useState<ProviderId>();
  const [error, setError] = useState('');
  useEffect(() => {
    rpcClient
      .call<ProviderId[]>('memory.connections')
      .then(setConnected)
      .catch(() => {});
  }, []);
  const programs = providers.filter((p) => p.installed && p.provider !== 'mock');
  if (!connected || !programs.length) return null;
  async function toggle(provider: ProviderId, connect: boolean) {
    setBusy(provider);
    setError('');
    try {
      setConnected(await rpcClient.call<ProviderId[]>('memory.connect', { provider, connect }));
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(undefined);
  }
  return (
    <section
      className="space-y-3 rounded-lg border border-zinc-800 p-4"
      data-testid="memory-outside"
    >
      <h2 className="font-medium">{t('memory.outside')}</h2>
      <p className="text-xs text-zinc-400">{t('memory.outsideHint')}</p>
      <ul className="space-y-2">
        {programs.map(({ provider }) => {
          const on = connected.includes(provider);
          return (
            <li key={provider} className="flex items-center justify-between gap-3">
              <span>
                {t('memory.programs.' + provider)}
                {on && <small className="ml-2 text-emerald-300">{t('memory.connected')}</small>}
              </span>
              <button
                type="button"
                data-testid={`memory-connect-${provider}`}
                className="text-blue-300 disabled:opacity-40"
                disabled={!!busy}
                onClick={() => void toggle(provider, !on)}
              >
                {t(
                  busy === provider
                    ? 'memory.connecting'
                    : on
                      ? 'memory.disconnect'
                      : 'memory.connect',
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}
