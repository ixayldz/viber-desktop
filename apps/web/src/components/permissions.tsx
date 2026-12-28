import type { PolicyRule, PolicyStatus, PolicyTestResult } from '@viber-desktop/contracts';
import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { patternText } from '../lib/permission';
import { rpcClient, useAppStore } from '../store/app-store';
import { Sandbox } from './sandbox';

const decisions = ['allow', 'ask', 'deny'] as const;
const field = 'rounded border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100';

export function Permissions({ projectId }: { projectId: string | null }) {
  const { t } = useTranslation();
  const projects = useAppStore((s) => s.projects);
  const [status, setStatus] = useState<PolicyStatus>();
  const [error, setError] = useState('');
  const [pattern, setPattern] = useState('');
  const [decision, setDecision] = useState<PolicyRule['decision']>('allow');
  const [everywhere, setEverywhere] = useState(false);
  const [command, setCommand] = useState('');
  const [result, setResult] = useState<PolicyTestResult>();
  const run = (work: Promise<void>) => work.catch((e) => setError(messageOf(e)));
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    rpcClient
      .call<PolicyStatus>('policy.get', { projectId })
      .then((s) => active && setStatus(s))
      .catch((e) => active && setError(messageOf(e)));
    return () => {
      active = false;
    };
  }, [projectId]);
  async function save(rules: PolicyRule[]) {
    setError('');
    setResult(undefined);
    const revision = status?.revision;
    setStatus(await rpcClient.call<PolicyStatus>('policy.set', { projectId, revision, rules }));
  }
  async function add() {
    if (!status || !pattern.trim()) return;
    const project = projects.find((p) => p.id === projectId)?.rootPath;
    await save([
      ...status.personal,
      {
        id: `rule-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'command',
        match: `glob:${pattern.trim()}`,
        decision,
        ...(everywhere || !project ? {} : { project }),
      },
    ]);
    setPattern('');
  }
  const rows = [
    ...(status?.personal ?? []).map((rule) => ({
      rule,
      own: true,
      where: t(rule.project ? 'permission.thisProject' : 'permission.everywhere'),
    })),
    ...(status?.repository ?? []).map((rule) => ({
      rule,
      own: false,
      where: t('permission.repository'),
    })),
  ];
  return (
    <main className="flex-1 overflow-auto p-6 text-sm">
      <div className="mx-auto max-w-3xl space-y-5">
        <h1 className="text-lg font-semibold">{t('permission.title')}</h1>
        <p className="text-zinc-400">{t(projectId ? 'permission.help' : 'memory.choose')}</p>
        <Sandbox />
        {[...(status?.errors ?? []), error].filter(Boolean).map((text) => (
          <p key={text} role="alert" className="text-red-300">
            {text}
          </p>
        ))}
        {status && (
          <>
            <ul className="permission-list">
              {rows.map(({ rule, own, where }) => (
                <li key={(own ? '' : 'repository:') + rule.id} data-testid="permission-rule">
                  <strong className={rule.decision}>{t(`permission.${rule.decision}`)}</strong>
                  <code>{patternText(rule.match)}</code>
                  <small>{where}</small>
                  {own && status.editable && (
                    <button
                      type="button"
                      aria-label={`${t('permission.remove')} ${patternText(rule.match)}`}
                      onClick={() => void run(save(status.personal.filter((r) => r !== rule)))}
                    >
                      <Trash2 />
                    </button>
                  )}
                </li>
              ))}
              {!rows.length && <li className="text-zinc-400">{t('permission.none')}</li>}
            </ul>
            {status.editable ? (
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(add());
                }}
              >
                <select
                  aria-label={t('permission.decision')}
                  className={field}
                  value={decision}
                  onChange={(e) => setDecision(e.target.value as PolicyRule['decision'])}
                >
                  {decisions.map((d) => (
                    <option key={d} value={d}>
                      {t(`permission.${d}`)}
                    </option>
                  ))}
                </select>
                <input
                  className={`${field} min-w-48 flex-1 font-mono`}
                  aria-label={t('permission.command')}
                  placeholder="pnpm deploy *"
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                />
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={everywhere}
                    onChange={(e) => setEverywhere(e.target.checked)}
                  />
                  {t('permission.everywhere')}
                </label>
                <button type="submit" className="primary" disabled={!pattern.trim()}>
                  {t('permission.add')}
                </button>
              </form>
            ) : (
              <p className="text-amber-300">{t('permission.comments')}</p>
            )}
            <form
              className="space-y-2 border-t border-zinc-800 pt-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!command.trim()) return;
                const params = { projectId, command };
                void run(rpcClient.call<PolicyTestResult>('policy.test', params).then(setResult));
              }}
            >
              <label className="block space-y-2">
                <span className="font-medium">{t('permission.try')}</span>
                <input
                  className={`${field} block w-full font-mono`}
                  placeholder="pnpm test && git push"
                  value={command}
                  onChange={(e) => {
                    setCommand(e.target.value);
                    setResult(undefined);
                  }}
                />
              </label>
              {result && (
                <p role="status">
                  <strong>{t(`permission.result.${result.decision}`)}</strong>{' '}
                  {result.matches[0]?.reason}
                </p>
              )}
            </form>
          </>
        )}
      </div>
    </main>
  );
}
