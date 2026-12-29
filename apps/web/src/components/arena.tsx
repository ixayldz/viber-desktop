import {
  type ArenaDiagnosis,
  type IntegrationPreview,
  type Item,
  type ProviderId,
  TaskSplitSchema,
  type Thread,
} from '@viber-desktop/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { confirmTrust } from '../lib/trust';
import { rpcClient, useAppStore } from '../store/app-store';
import { ModelSelect } from './run-options';

interface Row {
  key: string;
  task: string;
  provider: ProviderId;
  model?: string;
}
const row = (task = '', provider: ProviderId = 'mock'): Row => ({
  key: crypto.randomUUID(),
  task,
  provider,
});
const field = 'rounded-lg bg-zinc-950 px-3 py-2 text-sm text-zinc-100';
const action =
  'rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-40';

export function Arena({ projectId }: { projectId: string | null }) {
  const { t } = useTranslation();
  const threads = useAppStore((s) => s.threads);
  const runs = useAppStore((s) => s.runs)
    .filter((r) => r.kind === 'arena' && r.projectId === projectId)
    .sort((a, b) => b.createdAt - a.createdAt);
  const providers = useAppStore((s) => s.providers).filter(
    (p) => p.installed && p.authenticated !== false,
  );
  const [merged, setMerged] = useState<IntegrationPreview & { runId: string }>();
  const [diagnosis, setDiagnosis] = useState<ArenaDiagnosis>();
  const [goal, setGoal] = useState('');
  const [rows, setRows] = useState(() => {
    // Two different signed-in providers make the most useful comparison.
    const real = providers.map((p) => p.provider).filter((id) => id !== 'mock');
    return [row('', real[0]), row('', real[1] ?? real[0])];
  });
  const [split, setSplit] = useState(false);
  const [reserve, setReserve] = useState(0);
  const [previews, setPreviews] = useState<
    Record<string, { patch: string; truncated: boolean; version: number }>
  >({});
  async function compare(threads: Thread[]) {
    const results = await Promise.all(
      threads.map(async (th) => {
        const value = await rpcClient.call<{ patch: string; truncated: boolean }>('diff.preview', {
          threadId: th.id,
          scope: 'thread',
        });
        return [th.id, { ...value, version: th.updatedAt }] as const;
      }),
    );
    setPreviews((old) => ({ ...old, ...Object.fromEntries(results) }));
  }
  const [planId, setPlanId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const plan = threads.find((th) => th.id === planId);
  const live = rows.some((r) => r.provider !== 'mock');
  const mixed = live && rows.some((r) => r.provider === 'mock');
  const first = rows[0]?.provider;
  const waiting = plan && ['running', 'preparing', 'awaiting_approval'].includes(plan.status);
  async function perform(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function start(planning: boolean) {
    if (
      projectId &&
      !(await confirmTrust(projectId, t('composer.trust'), planning ? first === 'mock' : !live))
    )
      return;
    if (planning) {
      const pending = await rpcClient.call<Thread>('arena.plan', {
        projectId,
        goal,
        provider: first,
      });
      setPlanId(pending.id);
      return;
    }
    await rpcClient.call('arena.start', {
      reservePercent: reserve,
      projectId,
      goal,
      contenders: rows.map((r) => ({ provider: r.provider, model: r.model })),
      tasks: split ? rows.map((r) => r.task) : undefined,
    });
    setGoal('');
    setRows(rows.map((r) => ({ ...r, task: '' })));
    setPlanId('');
  }
  async function loadPlan() {
    const { items } = await rpcClient.call<{ items: Item[] }>('thread.get', { threadId: planId });
    const last = items
      .reverse()
      .find((item) => item.type === 'agent_message' && item.status === 'completed');
    if (last?.type !== 'agent_message') throw Error(t('arena.invalid'));
    try {
      const { tasks } = TaskSplitSchema.parse(
        JSON.parse(
          last.text
            .trim()
            .replace(/^```(?:json)?/i, '')
            .replace(/```$/, ''),
        ),
      );
      setRows(tasks.map((task, i) => row(task, rows[i]?.provider ?? first)));
      setSplit(true);
      setPlanId('');
    } catch {
      throw Error(t('arena.invalid'));
    }
  }
  if (!projectId) return <p className="p-6">{t('memory.choose')}</p>;
  return (
    <main className="min-w-0 flex-1 overflow-auto p-6 text-sm">
      <div className="mx-auto max-w-5xl space-y-5">
        <h1 className="text-lg font-semibold">{t('arena.title')}</h1>
        <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
          <div className="flex gap-2">
            {[false, true].map((v) => (
              <button
                key={String(v)}
                type="button"
                className={v === split ? action : 'rounded-lg px-3 text-zinc-400'}
                onClick={() => setSplit(v)}
              >
                {t(v ? 'arena.split' : 'arena.compare')}
              </button>
            ))}
          </div>
          <p className="text-xs text-zinc-400">{t(split ? 'arena.parts' : 'arena.same')}</p>
          {live && (
            <label className="block text-xs">
              {t('arena.reserve')}{' '}
              <select
                className={field}
                value={reserve}
                onChange={(e) => setReserve(Number(e.target.value))}
              >
                {[0, 5, 10, 15, 20, 30, 50].map((n) => (
                  <option key={n} value={n}>
                    {n}%
                  </option>
                ))}
              </select>
              {reserve > 0 && <span className="block muted">{t('arena.reserveHelp')}</span>}
            </label>
          )}
          <textarea
            data-testid="arena-goal"
            className={field + ' w-full'}
            maxLength={12000}
            value={goal}
            placeholder={t('flow.goal')}
            onChange={(e) => {
              setGoal(e.target.value);
              setPlanId('');
            }}
          />
          {rows.map((r, i) => (
            <div key={r.key} className="flex flex-wrap items-center gap-3">
              <span className="text-zinc-500">{i + 1}</span>
              <ModelSelect
                label={`${t('composer.model')} ${i + 1}`}
                value={r}
                onChange={(next) =>
                  setRows(rows.map((a) => (a === r ? { ...a, model: undefined, ...next } : a)))
                }
              />
              {split && (
                <textarea
                  maxLength={2400}
                  className={field + ' min-w-52 flex-1'}
                  data-testid="arena-task"
                  placeholder={t('arena.task')}
                  value={r.task}
                  onChange={(e) =>
                    setRows(rows.map((a) => (a === r ? { ...a, task: e.target.value } : a)))
                  }
                />
              )}
              {rows.length > 2 && (
                <button type="button" onClick={() => setRows(rows.filter((a) => a !== r))}>
                  {t('flow.remove')}
                </button>
              )}
            </div>
          ))}
          {mixed && <p className="text-amber-300">{t('arena.mixed')}</p>}
          <div className="flex flex-wrap items-center gap-4 text-xs">
            {rows.length < 4 && (
              <button type="button" onClick={() => setRows([...rows, row('', first)])}>
                {t('arena.add')}
              </button>
            )}
            {split && (
              <button
                type="button"
                data-testid="arena-plan"
                disabled={!!waiting || busy || !goal.trim() || first === 'acp' || mixed}
                className="text-blue-300 disabled:opacity-40"
                onClick={() => void perform(() => start(true))}
              >
                {t('arena.plan')}
              </button>
            )}
            {plan && (
              <button
                type="button"
                onClick={() => void useAppStore.getState().selectThread(plan.id)}
              >
                {t('status.' + plan.status)} ↗
              </button>
            )}
            {split && plan?.status === 'idle' && (
              <button
                type="button"
                data-testid="arena-load"
                className="text-emerald-300"
                onClick={() => void perform(loadPlan)}
              >
                {t('arena.load')}
              </button>
            )}
            <button
              type="button"
              data-testid="arena-start"
              className={action + ' ml-auto'}
              disabled={
                !!waiting ||
                busy ||
                mixed ||
                !goal.trim() ||
                (split && !TaskSplitSchema.safeParse({ tasks: rows.map((r) => r.task) }).success)
              }
              onClick={() => void perform(() => start(false))}
            >
              {t('arena.start')}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-red-300">
              {error}
            </p>
          )}
        </section>
        {runs.map((run) => {
          const group = threads
            .filter((th) => th.runId === run.id)
            .sort((a, b) => a.title.localeCompare(b.title));
          const done = group.every((th) => ['idle', 'interrupted', 'error'].includes(th.status));
          return (
            <article key={run.id} className="space-y-3">
              <h2 className="font-medium">
                {String(run.config.goal)} ·{' '}
                <span className="text-blue-300">{t('arena.' + run.state)}</span>
              </h2>
              {group.length > 0 &&
                group.every((th) =>
                  ['idle', 'interrupted', 'error', 'archived'].includes(th.status),
                ) && (
                  <button
                    data-testid="compare-diffs"
                    className="text-xs text-blue-300"
                    disabled={busy}
                    type="button"
                    onClick={() => void perform(() => compare(group))}
                  >
                    {t('arena.diffs')}
                  </button>
                )}
              {run.state === 'integrated' && (
                <p className="text-emerald-300 break-all">
                  {String(run.data.branch)} · {String(run.data.commit)} ·{' '}
                  {run.data.passed == null
                    ? t('arena.skipped')
                    : 'node --test ✓ ' + String(run.data.passed)}
                </p>
              )}
              {run.state === 'parallel' &&
                group.length >= 2 &&
                group.every((th) => th.status === 'idle') && (
                  <section className="space-y-2">
                    <button
                      type="button"
                      className={action}
                      disabled={busy}
                      data-testid="merge-preview"
                      onClick={() =>
                        void perform(async () => {
                          setMerged(undefined);
                          setDiagnosis(undefined);
                          setMerged({
                            ...(await rpcClient.call<IntegrationPreview>('arena.preview', {
                              runId: run.id,
                            })),
                            runId: run.id,
                          });
                        })
                      }
                    >
                      {t('arena.preview')}
                    </button>
                    {merged?.runId === run.id && (
                      <div className="space-y-3">
                        <p>{merged.branch}</p>
                        <pre className="max-h-80 overflow-auto bg-zinc-950 p-3 text-xs">
                          {merged.patch}
                        </pre>
                        {!merged.truncated && group.length === 2 && (
                          <div>
                            <button
                              type="button"
                              className={action}
                              disabled={busy}
                              onClick={() =>
                                void perform(async () => {
                                  if (!window.confirm(t('arena.diagnoseConfirm'))) return;
                                  setDiagnosis(undefined);
                                  setDiagnosis(
                                    await rpcClient.call<ArenaDiagnosis>('arena.diagnose', {
                                      runId: run.id,
                                      tree: merged.tree,
                                    }),
                                  );
                                })
                              }
                            >
                              {t('arena.diagnose')}
                            </button>
                            {diagnosis && (
                              <div role="status" className="mt-2">
                                {diagnosis.results.map((result, i) => (
                                  <p key={['base', 'A', 'B', 'AB'][i]}>
                                    {[t('arena.base'), 'A', 'B', 'A+B'][i]} ·{' '}
                                    {t('arena.' + result.state)} {result.count}
                                  </p>
                                ))}
                                {diagnosis.combinedOnly && (
                                  <strong>{t('arena.combinedOnly')}</strong>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                        {merged.truncated ? (
                          <p>{t('arena.tooLarge')}</p>
                        ) : (
                          [true, false].map((runTests) => (
                            <button
                              key={String(runTests)}
                              type="button"
                              disabled={busy}
                              className={runTests ? action : 'ml-3 text-xs text-blue-300'}
                              onClick={() =>
                                void perform(async () => {
                                  if (
                                    !window.confirm(
                                      t(runTests ? 'arena.testConfirm' : 'arena.branchConfirm') +
                                        ' ' +
                                        merged.branch,
                                    )
                                  )
                                    return;
                                  await rpcClient.call('arena.integrate', {
                                    runId: run.id,
                                    tree: merged.tree,
                                    runTests,
                                  });
                                })
                              }
                            >
                              {t(runTests ? 'arena.testMerge' : 'arena.noTestMerge')}
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </section>
                )}
              <div className="grid gap-3 md:grid-cols-2">
                {group.map((th) => (
                  <section
                    key={th.id}
                    className="space-y-2 rounded-xl border border-zinc-800 p-4 text-xs"
                  >
                    <button
                      type="button"
                      className="text-left text-sm text-blue-300"
                      onClick={() => void useAppStore.getState().selectThread(th.id)}
                    >
                      {th.title} ↗
                    </button>
                    <p>
                      {t('providerNames.' + th.provider)} · {th.model ?? t('flow.defaultModel')} ·{' '}
                      {t('status.' + th.status)}
                    </p>
                    <p className="font-mono text-zinc-400">
                      ↑ {th.usage.inputTokens ?? '—'} · ↓ {th.usage.outputTokens ?? '—'} ·{' '}
                      {th.usage.costUsd === undefined ? '—' : '$' + th.usage.costUsd.toFixed(4)}
                    </p>
                    <button
                      type="button"
                      className="mr-3 text-blue-300"
                      onClick={() => {
                        const s = useAppStore.getState();
                        s.setRightTab('diff');
                        void s.selectThread(th.id);
                      }}
                    >
                      {t('rightPanel.diff')} ↗
                    </button>
                    {run.state === 'comparing' && (
                      <button
                        data-testid="arena-pick"
                        type="button"
                        className={action}
                        disabled={!done || th.status !== 'idle' || busy}
                        onClick={() =>
                          void perform(async () => {
                            await rpcClient.call('arena.pick', { runId: run.id, threadId: th.id });
                          })
                        }
                      >
                        {t('arena.pick')}
                      </button>
                    )}
                    {previews[th.id]?.version === th.updatedAt && (
                      <div className="mt-2 min-w-0 rounded-lg bg-zinc-950 p-2">
                        <p className="mb-2 text-zinc-400">
                          {t('arena.files', {
                            count: previews[th.id]?.patch.match(/^diff --git /gm)?.length ?? 0,
                          })}
                          {previews[th.id]?.truncated ? ' +' : ''}
                        </p>
                        <pre
                          data-testid="arena-patch"
                          className="max-h-64 overflow-auto whitespace-pre-wrap break-all"
                        >
                          {previews[th.id]?.patch || t('rightPanel.emptyDiff')}
                          {previews[th.id]?.truncated ? '…' : ''}
                        </pre>
                      </div>
                    )}
                    {run.data.winner === th.id && (
                      <span className="text-emerald-300">{t('arena.winner')}</span>
                    )}
                  </section>
                ))}
              </div>
            </article>
          );
        })}
      </div>
    </main>
  );
}
