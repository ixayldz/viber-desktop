import type {
  ApprovedSpec,
  BrowserCheck,
  BrowserResult,
  BrowserStep,
  Evaluation,
  PipelineRecommendation,
  ProviderId,
} from '@viber-desktop/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { confirmTrust } from '../lib/trust';
import { rpcClient, useAppStore } from '../store/app-store';

export function Pipelines() {
  const { t } = useTranslation();
  const runs = useAppStore((s) => s.runs);
  const projectId = useAppStore((s) => s.selectedProjectId);
  const providers = useAppStore((s) => s.providers);
  const [report, setReport] = useState<PipelineRecommendation>();
  const [models, setModels] = useState<Record<string, string>>({});
  const catalog = useAppStore((s) => s.modelsByProvider);
  const loadModels = useAppStore((s) => s.loadModels);
  const [roles, setRoles] = useState<Record<'planner' | 'generator' | 'evaluator', ProviderId>>({
    planner: 'codex',
    generator: 'codex',
    evaluator: 'codex',
  });
  const threads = useAppStore((s) => s.threads);
  const [check, setCheck] = useState(false);
  const [multi, setMulti] = useState(false);
  const [next, setNext] = useState<(BrowserStep & { id: string })[]>([]);
  const [file, setFile] = useState('index.html');
  const [button, setButton] = useState('');
  const [visibleText, setVisibleText] = useState('');
  const [demo, setDemo] = useState(false);
  const [goal, setGoal] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = providers.some((p) => p.provider === 'codex' && p.installed && p.authenticated);
  useEffect(() => {
    if (ready && !demo && !catalog.codex)
      void loadModels('codex').catch((e) => setError(messageOf(e)));
  }, [ready, demo, catalog.codex, loadModels]);
  function available(id: string) {
    const p = (report?.providers ?? providers).find((p) => p.provider === id);
    return p?.installed && p.authenticated !== false;
  }
  async function recommend() {
    setBusy(true);
    setError('');
    try {
      const result = await rpcClient.call<PipelineRecommendation>('pipeline.recommend', {});
      setReport(result);
      if (result.roles) {
        setRoles(result.roles);
        setModels({});
        await Promise.allSettled(
          [...new Set(Object.values(result.roles))].map((id) => loadModels(id)),
        );
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function handoff(runId: string, threadId: string, provider: string) {
    if (busy || !window.confirm(t('flow.share', { provider: t('providerNames.' + provider) })))
      return;
    setBusy(true);
    setError('');
    try {
      await rpcClient.call('pipeline.handoff', { runId, threadId, provider });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function act(runId?: string, action?: string) {
    if (!projectId || busy) return;
    setBusy(true);
    setError('');
    try {
      if (runId) await rpcClient.call('pipeline.control', { runId, action });
      else {
        if (!(await confirmTrust(projectId, t('composer.trust'), demo))) return;
        await rpcClient.call('pipeline.start', {
          projectId,
          goal,
          ...(check
            ? {
                browserCheck: {
                  file,
                  visibleText,
                  mode: multi ? 'static' : 'inline',
                  next: next.map((s) => ({
                    visibleText: s.visibleText,
                    ...(s.button?.trim() ? { button: s.button } : {}),
                  })),
                  ...(button.trim() ? { button } : {}),
                },
              }
            : {}),
          ...(demo
            ? { planner: 'mock', generator: 'mock', evaluator: 'mock' }
            : { ...roles, models }),
        });
        setGoal('');
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="flex-1 overflow-y-auto px-6 py-5 text-sm">
      <div className="mx-auto max-w-4xl space-y-5">
        <h1 className="text-lg font-semibold">{t('nav.pipelines')}</h1>
        <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
          <textarea
            className="w-full resize-y rounded-lg bg-zinc-950 p-3"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder={t('flow.goal')}
          />
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={check} onChange={(e) => setCheck(e.target.checked)} />
            {t('flow.browserCheck')}
          </label>
          {check && (
            <div className="space-y-3 rounded-lg bg-zinc-950/50 p-3 text-xs">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={multi}
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    setMulti(enabled);
                    if (enabled && file === 'index.html') setFile('dist/index.html');
                    if (!enabled && file === 'dist/index.html') setFile('index.html');
                  }}
                />
                {t('flow.static')}
              </label>
              {multi && <p className="text-zinc-400">{t('flow.staticHint')}</p>}
              <div className="grid gap-2 text-xs sm:grid-cols-3">
                <label>
                  {t('flow.file')}
                  <input
                    className="mt-1 block w-full rounded bg-zinc-950 p-2"
                    value={file}
                    maxLength={180}
                    onChange={(e) => setFile(e.target.value)}
                  />
                </label>
                <label>
                  {t('flow.button')}
                  <input
                    className="mt-1 block w-full rounded bg-zinc-950 p-2"
                    value={button}
                    maxLength={120}
                    onChange={(e) => setButton(e.target.value)}
                  />
                </label>
                <label>
                  {t('flow.visibleText')}
                  <input
                    className="mt-1 block w-full rounded bg-zinc-950 p-2"
                    value={visibleText}
                    maxLength={300}
                    onChange={(e) => setVisibleText(e.target.value)}
                  />
                </label>
              </div>
              {next.map((step, i) => (
                <div key={step.id} className="flex items-end gap-2">
                  <span className="pb-2">{i + 2}.</span>
                  <label className="flex-1">
                    {t('flow.button')}
                    <input
                      className="mt-1 block w-full rounded bg-zinc-950 p-2"
                      maxLength={120}
                      value={step.button ?? ''}
                      onChange={(e) =>
                        setNext(
                          next.map((s, j) => (i === j ? { ...s, button: e.target.value } : s)),
                        )
                      }
                    />
                  </label>
                  <label className="flex-1">
                    {t('flow.visibleText')}
                    <input
                      className="mt-1 block w-full rounded bg-zinc-950 p-2"
                      maxLength={300}
                      value={step.visibleText}
                      onChange={(e) =>
                        setNext(
                          next.map((s, j) => (i === j ? { ...s, visibleText: e.target.value } : s)),
                        )
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="p-2 text-zinc-400"
                    onClick={() => setNext(next.filter((_, j) => j !== i))}
                  >
                    {t('flow.remove')}
                  </button>
                </div>
              ))}
              {next.length < 4 && (
                <button
                  type="button"
                  className="text-blue-300"
                  onClick={() => setNext([...next, { id: crypto.randomUUID(), visibleText: '' }])}
                >
                  {t('flow.addStep')}
                </button>
              )}
              {multi && !file.includes('/') && <p role="alert">{t('flow.folder')}</p>}
            </div>
          )}
          {!demo && (
            <div className="space-y-2">
              <button
                data-testid="recommend"
                type="button"
                disabled={busy}
                className="rounded-md border border-blue-800 px-3 py-2 text-blue-200 disabled:opacity-50"
                onClick={() => void recommend()}
              >
                {t('flow.recommend')}
              </button>
              {report && (
                <div className="flex flex-wrap gap-3 text-xs text-zinc-300" aria-live="polite">
                  {report.providers.map((p) => (
                    <div className="rounded bg-zinc-950 px-3 py-2" key={p.provider}>
                      <strong>{t('providerNames.' + p.provider)}</strong> ·{' '}
                      {!p.installed
                        ? t('flow.missing')
                        : p.authenticated === false
                          ? t('flow.login')
                          : p.authenticated === null
                            ? t('flow.unknownAuth')
                            : t('flow.capacity', {
                                active: p.active,
                                quota:
                                  p.remainingPercent === null
                                    ? t('flow.unknown')
                                    : p.remainingPercent + '%',
                              })}
                    </div>
                  ))}
                  <p className="w-full text-zinc-400" data-testid="route-status">
                    {t(report.roles ? 'flow.suggested' : 'flow.noRoute')}
                  </p>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-4">
            {(['planner', 'generator', 'evaluator'] as const).map((role) => (
              <div key={role} className="flex flex-col gap-1 text-xs text-zinc-400">
                {t('flow.' + role)}
                <select
                  className="rounded bg-zinc-800 p-2 text-zinc-100"
                  value={demo ? 'mock' : roles[role]}
                  aria-label={t('flow.' + role)}
                  disabled={demo || busy}
                  onChange={(e) => {
                    const id = e.target.value as ProviderId;
                    setRoles({ ...roles, [role]: id });
                    setModels((old) => {
                      const next = { ...old };
                      delete next[role];
                      return next;
                    });
                    void loadModels(id).catch((e) => setError(messageOf(e)));
                  }}
                >
                  {(demo
                    ? ['mock']
                    : role === 'generator'
                      ? ['codex', 'claude', 'acp']
                      : ['claude', 'codex']
                  ).map((id) => (
                    <option key={id} value={id} disabled={!demo && !available(id)}>
                      {t('providerNames.' + id)}
                    </option>
                  ))}
                </select>
                {!demo && roles[role] !== 'acp' && (
                  <select
                    aria-label={t('flow.' + role) + ' model'}
                    disabled={busy}
                    className="max-w-52 rounded bg-zinc-950 p-2"
                    value={models[role] ?? ''}
                    onFocus={() => {
                      if (!catalog[roles[role]])
                        void loadModels(roles[role]).catch((e) => setError(messageOf(e)));
                    }}
                    onChange={(e) => {
                      const next = { ...models };
                      if (e.target.value) next[role] = e.target.value;
                      else delete next[role];
                      setModels(next);
                    }}
                  >
                    <option value="">{t('flow.defaultModel')}</option>
                    {catalog[roles[role]]?.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <label className="text-xs">
              <input
                type="checkbox"
                disabled={busy}
                checked={demo}
                onChange={(e) => setDemo(e.target.checked)}
              />{' '}
              {t('flow.demo')}
            </label>
            <button
              type="button"
              className="rounded-lg bg-blue-600 px-4 py-2 disabled:opacity-40"
              disabled={
                busy ||
                !projectId ||
                !goal.trim() ||
                (check &&
                  (!file.trim() ||
                    !visibleText.trim() ||
                    next.some((s) => !s.visibleText.trim()) ||
                    (multi && !file.includes('/')))) ||
                (!demo && Object.values(roles).some((r) => !available(r)))
              }
              onClick={() => void act()}
            >
              {t('flow.start')}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-red-300">
              {error}
            </p>
          )}
        </section>
        {runs
          .filter((run) => run.kind === 'pipeline' && run.projectId === projectId)
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((run) => {
            const browser = run.data.browser as BrowserResult | undefined;
            const test = run.config.browserCheck as BrowserCheck | undefined;
            const thread = threads.find((th) => th.id === run.data.threadId);
            const transfers = run.data.handoffs as
              | { role: string; from: string; to: string }[]
              | undefined;
            const spec = run.data.spec as ApprovedSpec | undefined;
            const feedback = run.data.feedback as Evaluation | undefined;
            return (
              <article key={run.id} className="space-y-3 rounded-xl border border-zinc-800 p-4">
                <div className="flex justify-between text-xs text-blue-300">
                  <span>{t('flow.' + run.state)}</span>
                  <span>
                    {t('flow.attempt')} {String(run.data.attempt)} /{' '}
                    {String(run.config.maxIterations)}
                  </span>
                </div>
                <h2 className="font-semibold">{String(run.config.goal)}</h2>
                <div className="flex flex-wrap gap-3 text-xs text-zinc-400">
                  {(['planner', 'generator', 'evaluator'] as const).map((role) => (
                    <span key={role}>
                      {t('flow.' + role)} · {t('providerNames.' + String(run.config[role]))}{' '}
                      {(run.config.models as Record<string, string> | undefined)?.[role]}
                    </span>
                  ))}
                </div>
                {test && (
                  <div className="rounded bg-zinc-900 p-3 text-xs">
                    <span className="text-zinc-400">
                      {test.file} · {t(test.mode === 'static' ? 'flow.static' : 'flow.inline')}
                    </span>
                    {[test, ...(test.next ?? [])].map((s, i) => (
                      <p
                        // biome-ignore lint/suspicious/noArrayIndexKey: Saved step numbers are immutable and may repeat the same action.
                        key={i + 1}
                        className={
                          browser?.step === i + 1 && !browser.passed ? 'text-amber-300' : ''
                        }
                      >
                        {i + 1}. {[s.button, s.visibleText].filter(Boolean).join(' → ')}
                      </p>
                    ))}
                    {browser?.assets !== undefined && (
                      <p>{t('flow.assets', { count: browser.assets })}</p>
                    )}
                    {browser && (
                      <p
                        data-testid="browser-result"
                        className={browser.passed ? 'text-emerald-300' : 'text-amber-300'}
                      >
                        {t('flow.browser.' + browser.reason)}
                      </p>
                    )}
                  </div>
                )}
                {transfers?.map((h) => (
                  <p key={h.role} className="text-xs text-blue-300">
                    {t('flow.' + h.role)} · {t('providerNames.' + h.from)} →{' '}
                    {t('providerNames.' + h.to)}
                  </p>
                ))}
                {run.state === 'awaiting_handoff' && thread && (
                  <div className="space-y-2 text-amber-200">
                    <p>{t('flow.transferHint')}</p>
                    {providers
                      .filter(
                        (p) =>
                          p.provider !== 'mock' &&
                          p.provider !== thread.provider &&
                          p.installed &&
                          p.authenticated === true &&
                          (thread.role === 'generator' || p.provider !== 'acp'),
                      )
                      .map((p) => (
                        <button
                          key={p.provider}
                          type="button"
                          className="mr-2 rounded bg-blue-700 p-2 text-white"
                          disabled={busy}
                          onClick={() => void handoff(run.id, thread.id, p.provider)}
                        >
                          {t('flow.transfer', { provider: t('providerNames.' + p.provider) })}
                        </button>
                      ))}
                  </div>
                )}
                {spec && (
                  <>
                    <p className="whitespace-pre-wrap text-zinc-300">{spec.plan}</p>
                    <ol className="list-decimal space-y-2 pl-5">
                      {spec.criteria.map((text, i) => {
                        const result = feedback?.criteria.find((c) => c.id === i + 1);
                        return (
                          <li key={text}>
                            {text}
                            {result && (
                              <p className="text-xs text-zinc-400">
                                {result.result} · {result.evidence}
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                  </>
                )}
                {feedback && <p>{feedback.summary}</p>}
                {!!run.data.error && <p className="text-red-300">{String(run.data.error)}</p>}
                <div className="flex gap-4 text-xs">
                  {run.state === 'needs_human' && !!run.data.interruptedStage && (
                    <button
                      className="primary"
                      type="button"
                      disabled={busy}
                      onClick={() => void act(run.id, 'resume')}
                    >
                      {t('desk.resume')}
                    </button>
                  )}
                  {run.state === 'awaiting_spec_approval' && (
                    <button
                      type="button"
                      className="rounded bg-emerald-700 px-3 py-2"
                      disabled={busy}
                      onClick={() => void act(run.id, 'approve_spec')}
                    >
                      {t('flow.approve')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const store = useAppStore.getState();
                      store.setMainView('threads');
                      void store.selectThread(String(run.data.threadId));
                    }}
                  >
                    {t('flow.open')}
                  </button>
                  {!['aborted', 'needs_human', 'final_review'].includes(run.state) && (
                    <button
                      type="button"
                      className="text-red-300"
                      disabled={busy}
                      onClick={() => void act(run.id, 'abort')}
                    >
                      {t('flow.abort')}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
      </div>
    </main>
  );
}
