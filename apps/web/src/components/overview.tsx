import type { OverlapReport, Thread, ThreadStatus } from '@viber-desktop/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { rpcClient, useAppStore } from '../store/app-store';
export function Overview({ stats }: { stats: boolean }) {
  const { t } = useTranslation();
  const all = useAppStore((s) => s.threads),
    projectId = useAppStore((s) => s.selectedProjectId);
  const threads = all.filter((thread) => thread.projectId === projectId);
  const groups: ThreadStatus[] = [
    'preparing',
    'running',
    'awaiting_approval',
    'awaiting_review',
    'error',
    'interrupted',
    'idle',
  ];
  if (stats) {
    const totals = new Map<
      string,
      { threads: number; input?: number; output?: number; cost?: number }
    >();
    for (const thread of threads) {
      const key = t('providerNames.' + thread.provider) + ' · ' + (thread.model ?? '—');
      const row = totals.get(key) ?? { threads: 0 };
      row.threads++;
      const { inputTokens, outputTokens, costUsd } = thread.usage;
      if (inputTokens !== undefined) row.input = (row.input ?? 0) + inputTokens;
      if (outputTokens !== undefined) row.output = (row.output ?? 0) + outputTokens;
      if (costUsd !== undefined) row.cost = (row.cost ?? 0) + costUsd;
      totals.set(key, row);
    }
    return (
      <main className="flex-1 overflow-auto p-6">
        <h1 className="mb-5 font-semibold">{t('nav.stats')}</h1>
        <table className="w-full text-right text-sm tabular-nums">
          <thead className="text-xs text-zinc-400">
            <tr>
              <th className="text-left">{t('composer.model')}</th>
              <th>{t('nav.threads')}</th>
              <th>{t('nav.input')}</th>
              <th>{t('nav.output')}</th>
              <th>{t('nav.cost')}</th>
            </tr>
          </thead>
          <tbody>
            {[...totals].map(([name, row]) => (
              <tr key={name} className="border-b border-zinc-800">
                <td className="py-4 text-left">{name}</td>
                <td>{row.threads}</td>
                <td>{row.input ?? '—'}</td>
                <td>{row.output ?? '—'}</td>
                <td>{row.cost?.toFixed(4) ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </main>
    );
  }
  return (
    <main className="flex min-w-0 flex-1 flex-col gap-3 overflow-auto p-4">
      {projectId && <OverlapPanel key={projectId} projectId={projectId} threads={threads} />}
      <div className="flex flex-1 gap-3">
        {groups.map((status) => {
          const items = threads.filter((t) => t.status === status);
          if (!items.length && !['running', 'awaiting_approval', 'idle'].includes(status))
            return null;
          return (
            <section key={status} className="min-w-56 flex-1 rounded-xl bg-zinc-900/60 p-3">
              <h2 className="mb-4 flex justify-between text-xs font-semibold text-zinc-400">
                {t('status.' + status)}
                <span>{items.length}</span>
              </h2>
              {items.map((thread) => (
                <button
                  type="button"
                  key={thread.id}
                  onClick={() => void useAppStore.getState().selectThread(thread.id)}
                  className="mb-3 block w-full rounded-lg border border-zinc-800 bg-zinc-900 p-3 text-left hover:border-blue-600"
                >
                  <span className="block truncate text-sm">{thread.title}</span>
                  <span className="mt-2 block text-xs text-zinc-400">
                    {t('providerNames.' + thread.provider)} · {thread.workspace.mode}
                  </span>
                </button>
              ))}
            </section>
          );
        })}
      </div>
    </main>
  );
}

function OverlapPanel({ projectId, threads }: { projectId: string; threads: Thread[] }) {
  const { t } = useTranslation();
  const [report, setReport] = useState<OverlapReport>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function scan() {
    setBusy(true);
    setReport(undefined);
    setError('');
    try {
      setReport(await rpcClient.call<OverlapReport>('worktree.overlaps', { projectId }));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2 text-xs">
      <button
        type="button"
        disabled={busy}
        className="rounded border border-zinc-700 px-3 py-2 text-blue-300 disabled:opacity-40"
        onClick={() => void scan()}
      >
        {t('memory.scan')}
      </button>
      {error && <p role="alert">{error}</p>}
      {report && (
        <>
          <p role="status">
            {t('memory.checked', {
              checked: report.checked,
              skipped: report.skipped.length,
              count: report.conflicts.length,
            })}
            {report.truncated ? ' +' : ''}
          </p>
          {report.conflicts.map((row) => (
            <div key={row.path} className="flex flex-wrap gap-3 rounded bg-amber-950/40 p-2">
              <code className="text-amber-300">{row.path}</code>
              {row.threads.map((id) => (
                <button
                  type="button"
                  key={id}
                  className="text-blue-300"
                  onClick={() => void useAppStore.getState().selectThread(id)}
                >
                  {threads.find((th) => th.id === id)?.title ?? id}
                </button>
              ))}
            </div>
          ))}
        </>
      )}
    </section>
  );
}
