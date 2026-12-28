import type { Automation, PolicyMode, ProviderId } from '@viber-desktop/contracts';
import { CalendarClock, Play, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { dayName, fromCron, type Repeat, toCron } from '../lib/schedule';
import { confirmTrust } from '../lib/trust';
import { rpcClient, useAppStore } from '../store/app-store';
import {
  defaultNetwork,
  loadOptions,
  ModelSelect,
  PolicySelect,
  useModelLabel,
} from './run-options';

const repeats: Repeat[] = ['hourly', 'daily', 'weekdays', 'weekly', 'custom'];

export function AutomationList({ projectId }: { projectId: string | null }) {
  const { t, i18n } = useTranslation();
  const threads = useAppStore((s) => s.threads).filter((th) => th.projectId === projectId);
  const modelLabel = useModelLabel();
  const [list, setList] = useState<Automation[]>([]);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState<{ provider: ProviderId; model?: string }>(() => {
    const { provider, model } = loadOptions();
    return { provider, model };
  });
  const [policy, setPolicy] = useState<PolicyMode>('auto_edits');
  const [when, setWhen] = useState(() => fromCron('0 9 * * *'));
  const [threadId, setThreadId] = useState('');
  const load = useCallback(
    () =>
      rpcClient
        .call<Automation[]>('automation.list', {})
        .then((all) => setList(all.filter((a) => a.projectId === projectId)))
        .catch((e) => setError(messageOf(e))),
    [projectId],
  );
  // A run that starts or ends changes the tasks, so that is the moment to look again.
  const seen = threads.map((th) => th.status).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload when tasks change.
  useEffect(() => {
    void load();
  }, [load, seen]);
  async function call(method: string, params: object) {
    setError('');
    try {
      await rpcClient.call(method, params);
      await load();
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    }
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    const thread = threads.find((th) => th.id === threadId);
    const target = thread ?? model;
    if (!projectId) return;
    if (!(await confirmTrust(projectId, t('composer.trust'), target.provider === 'mock'))) return;
    const saved = await call('automation.create', {
      projectId,
      name,
      prompt,
      schedule: toCron(when),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      kind: thread ? 'thread_wakeup' : 'new_thread',
      threadId: thread?.id,
      provider: target.provider,
      model: target.model,
      policyMode: policy,
      network: defaultNetwork(target.provider),
    });
    if (!saved) return;
    setName('');
    setPrompt('');
  }
  const describe = (cron: string) => {
    const s = fromCron(cron);
    if (s.repeat === 'custom') return cron;
    const day = s.repeat === 'weekly' ? ` · ${dayName(s.day, i18n.language)}` : '';
    return t(`automation.${s.repeat}`) + day + (s.repeat === 'hourly' ? '' : ` · ${s.time}`);
  };
  if (!projectId) return <p className="p-6">{t('memory.choose')}</p>;
  return (
    <main className="page">
      <h1>{t('automation.title')}</h1>
      <p className="muted">{t('automation.help')}</p>
      {list.map((a) => (
        <div className="row-card" key={a.id} data-testid="automation">
          <CalendarClock />
          <span>
            <strong>{a.name}</strong>
            <small>
              {describe(a.schedule)} · {modelLabel(a)}
            </small>
            {a.nextRunAt && (
              <small>
                {t('automation.next', {
                  time: new Date(a.nextRunAt).toLocaleString(i18n.language, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                })}
              </small>
            )}
            {a.lastError && <small role="alert">{a.lastError}</small>}
          </span>
          {a.lastThreadId && (
            <button
              type="button"
              onClick={() => void useAppStore.getState().selectThread(a.lastThreadId ?? null)}
            >
              {t('automation.last')}
            </button>
          )}
          <label>
            <input
              type="checkbox"
              checked={a.enabled}
              aria-label={`${t('automation.enabled')} ${a.name}`}
              onChange={(e) => {
                const enabled = e.target.checked;
                setList(list.map((x) => (x === a ? { ...x, enabled } : x)));
                void call('automation.update', { automationId: a.id, enabled }).then((ok) =>
                  ok ? undefined : load(),
                );
              }}
            />{' '}
            {t('automation.enabled')}
          </label>
          <button
            type="button"
            title={t('automation.run')}
            aria-label={`${t('automation.run')} ${a.name}`}
            onClick={() => void call('automation.runNow', { automationId: a.id })}
          >
            <Play />
          </button>
          <button
            type="button"
            aria-label={`${t('flow.remove')} ${a.name}`}
            onClick={() => {
              if (confirm(t('automation.removeConfirm')))
                void call('automation.delete', { automationId: a.id });
            }}
          >
            <Trash2 />
          </button>
        </div>
      ))}
      {!list.length && <p className="muted">{t('automation.none')}</p>}
      <form className="stack" onSubmit={(e) => void add(e)}>
        <h2>{t('automation.add')}</h2>
        <label>
          {t('automation.name')}
          <input
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('automation.nameHint')}
          />
        </label>
        <label>
          {t('automation.prompt')}
          <textarea
            required
            rows={4}
            maxLength={20000}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={t('automation.promptHint')}
          />
        </label>
        <div className="fields">
          <label>
            {t('automation.when')}
            <select
              value={when.repeat}
              onChange={(e) => setWhen({ ...when, repeat: e.target.value as Repeat })}
            >
              {repeats.map((r) => (
                <option key={r} value={r}>
                  {t(`automation.${r}`)}
                </option>
              ))}
            </select>
          </label>
          {when.repeat === 'weekly' && (
            <label>
              {t('automation.day')}
              <select value={when.day} onChange={(e) => setWhen({ ...when, day: e.target.value })}>
                {['1', '2', '3', '4', '5', '6', '0'].map((d) => (
                  <option key={d} value={d}>
                    {dayName(d, i18n.language)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {['daily', 'weekdays', 'weekly'].includes(when.repeat) && (
            <label>
              {t('automation.time')}
              <input
                type="time"
                required
                value={when.time}
                onChange={(e) => setWhen({ ...when, time: e.target.value })}
              />
            </label>
          )}
          {when.repeat === 'custom' && (
            <label>
              {t('automation.cron')}
              <input
                required
                value={when.cron}
                onChange={(e) => setWhen({ ...when, cron: e.target.value })}
              />
            </label>
          )}
          <label>
            {t('automation.where')}
            <select value={threadId} onChange={(e) => setThreadId(e.target.value)}>
              <option value="">{t('automation.fresh')}</option>
              {threads
                .filter((th) => !th.archivedAt && !th.role && !th.runId)
                .map((th) => (
                  <option key={th.id} value={th.id}>
                    {th.title}
                  </option>
                ))}
            </select>
          </label>
        </div>
        {!threadId && (
          <div className="fields">
            <ModelSelect label={t('composer.model')} value={model} onChange={setModel} />
            <PolicySelect
              provider={model.provider}
              value={policy}
              attended={false}
              onChange={setPolicy}
            />
          </div>
        )}
        <button type="submit" className="primary">
          {t('automation.save')}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
