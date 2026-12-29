import type { KeptStatus, SetupStatus, Thread } from '@viber-desktop/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { confirmTrust } from '../lib/trust';
import { rpcClient } from '../store/app-store';

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
const fields = [
  ['verify', 'pnpm check'],
  ['commands', 'pnpm install'],
  ['copy', '.env.local'],
] as const;
type Drafts = Record<(typeof fields)[number][0], string>;
const drafted = (s: SetupStatus): Drafts => ({
  verify: s.verify.join('\n'),
  commands: s.commands.join('\n'),
  copy: s.copy.join('\n'),
});

export function ProjectSetup({ projectId }: { projectId: string | null }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<SetupStatus>();
  const [draft, setDraft] = useState<Drafts>({ verify: '', commands: '', copy: '' });
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    rpcClient
      .call<SetupStatus>('setup.status', { projectId })
      .then((s) => {
        if (!active) return;
        setStatus(s);
        setDraft(drafted(s));
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      });
    return () => {
      active = false;
    };
  }, [projectId]);
  function change(field: keyof Drafts, text: string) {
    setDraft((d) => ({ ...d, [field]: text }));
    setSaved(false);
  }
  async function save() {
    if (!status || busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await rpcClient.call<SetupStatus>('setup.save', {
        projectId,
        revision: status.revision,
        verify: lines(draft.verify),
        commands: lines(draft.commands),
        copy: lines(draft.copy),
      });
      setStatus(next);
      setDraft(drafted(next));
      setSaved(true);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const locked = busy || !status?.editable;
  return (
    <main className="flex-1 overflow-auto p-6 text-sm">
      <div className="mx-auto max-w-3xl space-y-5">
        <h1 className="text-lg font-semibold">{t('setup.title')}</h1>
        <p className="text-zinc-400">{t(projectId ? 'setup.help' : 'memory.choose')}</p>
        {status && (
          <>
            {fields.map(([field, placeholder]) => {
              const missing = status.suggested[field].filter(
                (entry) => !lines(draft[field]).includes(entry),
              );
              return (
                <section key={field} className="space-y-2">
                  <label className="block space-y-2">
                    <span className="font-medium">{t(`setup.${field}`)}</span>
                    <textarea
                      data-testid={`setup-${field}`}
                      rows={4}
                      spellCheck={false}
                      disabled={locked}
                      placeholder={placeholder}
                      value={draft[field]}
                      onChange={(e) => change(field, e.target.value)}
                      className="block w-full rounded-lg border border-zinc-800 bg-zinc-900 p-3 font-mono text-xs text-zinc-100"
                    />
                  </label>
                  <p className="text-xs text-zinc-400">{t(`setup.${field}Hint`)}</p>
                  {!locked &&
                    missing.map((entry) => (
                      <button
                        key={entry}
                        type="button"
                        data-testid="setup-suggestion"
                        className="mr-2 rounded border border-zinc-700 px-2 py-1 font-mono text-xs text-blue-300"
                        onClick={() => change(field, [...lines(draft[field]), entry].join('\n'))}
                      >
                        + {entry}
                      </button>
                    ))}
                </section>
              );
            })}
            {projectId && <KeptProofList projectId={projectId} />}
            {status.editable ? (
              <button
                type="button"
                data-testid="setup-save"
                disabled={locked}
                onClick={() => void save()}
                className="rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-40"
              >
                {t('memory.save')}
              </button>
            ) : (
              <p className="text-amber-300">{t('setup.comments')}</p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-red-300">
            {error}
          </p>
        )}
        {saved && (
          <p role="status" className="text-emerald-300">
            {t('setup.saved')}
          </p>
        )}
      </div>
    </main>
  );
}

// The behaviours that every task of this project is measured against.
function KeptProofList({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<KeptStatus>();
  const [error, setError] = useState('');
  useEffect(() => {
    rpcClient
      .call<KeptStatus>('proof.kept', { projectId })
      .then(setStatus)
      .catch((e) => setError(messageOf(e)));
  }, [projectId]);
  async function drop(text: string) {
    setError('');
    try {
      const { revision } = status ?? {};
      setStatus(await rpcClient.call<KeptStatus>('proof.drop', { projectId, revision, text }));
    } catch (e) {
      setError(messageOf(e));
    }
  }
  if (!status?.checks.length && !error) return null;
  return (
    <section className="space-y-2" data-testid="kept-proofs">
      <h2 className="font-medium">
        {t('setup.proofs')} ({status?.checks.length ?? 0})
      </h2>
      <p className="text-xs text-zinc-400">{t('setup.proofsHint')}</p>
      <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800">
        {status?.checks.map((c) => (
          <li key={c.text} className="flex items-start gap-3 p-3">
            <span className="min-w-0 grow break-words">
              {c.text}
              {c.decision && (
                <details className="text-xs text-zinc-400">
                  <summary>
                    v{c.decision.version} · {c.decision.source.slice(0, 10)} · {c.decision.reason}
                  </summary>
                  {[c.decision, ...(c.previous ?? []).slice().reverse()].map((d) => (
                    <p key={d.version}>
                      v{d.version} · {new Date(d.savedAt).toLocaleDateString()} ·{' '}
                      {d.source.slice(0, 10)} · {d.reason}
                    </p>
                  ))}
                </details>
              )}
              <small className="block truncate font-mono text-xs text-zinc-400" title={c.command}>
                {c.command}
                {c.expect && ` → ${c.expect}`}
              </small>
            </span>
            <button
              type="button"
              data-testid="kept-proof-drop"
              className="shrink-0 text-xs text-zinc-400"
              onClick={() => void drop(c.text)}
            >
              {t('setup.drop')}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}

export function SetupBanner({ thread }: { thread: Thread }) {
  const { t } = useTranslation();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!thread.workspace.setupPending || !['error', 'interrupted'].includes(thread.status))
    return null;
  async function resume(skip: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const demo = thread.provider === 'mock';
      if ((skip && demo) || (await confirmTrust(thread.projectId, t('composer.trust'), demo)))
        await rpcClient.call('thread.resumeSetup', { threadId: thread.id, skip });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      role="alert"
      data-testid="setup-banner"
      className="flex flex-wrap items-center gap-3 border-t border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs"
    >
      <span className="grow">{error || t('setup.unfinished')}</span>
      <button
        type="button"
        data-testid="setup-retry"
        disabled={busy}
        onClick={() => void resume(false)}
        className="rounded bg-blue-600 px-3 py-1.5 text-white disabled:opacity-40"
      >
        {t('setup.retry')}
      </button>
      <button
        type="button"
        data-testid="setup-skip"
        disabled={busy}
        onClick={() => void resume(true)}
        className="rounded border border-zinc-700 px-3 py-1.5 disabled:opacity-40"
      >
        {t('setup.skip')}
      </button>
    </div>
  );
}
