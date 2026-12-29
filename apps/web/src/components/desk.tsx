import {
  ArrowUpRight,
  BookOpen,
  FolderPlus,
  Layers3,
  MessageSquare,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Workflow,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { desktop } from '../lib/desktop';
import { messageOf } from '../lib/error-text';
import { useAppStore } from '../store/app-store';
import { FallbackOrder } from './fallback-order';
import { Limits } from './limits';
import { AccountHistoryLine, PilotPanel } from './pilot-panel';
import { views } from './sidebar';

export function Welcome({ add, children }: { add: () => void; children: React.ReactNode }) {
  const { t } = useTranslation();
  const id = useAppStore((s) => s.selectedProjectId);
  const go = useAppStore((s) => s.setMainView);
  return (
    <main className="welcome">
      <div className="launch">
        <svg className="sea" viewBox="0 0 960 200" aria-hidden="true">
          {Array.from({ length: 32 }, (_, n) => (
            <path
              key={String(n * 4)}
              d={
                'M-10 ' +
                (64 + n * 3) +
                ' Q140 ' +
                (210 - n * 3) +
                ' 258 ' +
                (114 + n * 1.8) +
                ' T540 ' +
                (104 + n * 1.8) +
                ' Q675 ' +
                (190 + n * 1.3) +
                ' 780 ' +
                (71 + n * 3) +
                ' T1000 ' +
                (86 + n * 3)
              }
            />
          ))}
        </svg>
        <img className="emblem" src="/viber-desktop.svg" alt="" />
        <h1>{t(id ? 'desk.goal' : 'desk.begin')}</h1>
        {!id && (
          <>
            <p>{t('desk.guide')}</p>
            <button className="primary" type="button" onClick={add}>
              <FolderPlus />
              {t('desk.add')}
            </button>
          </>
        )}
        {id && children}
        <div className="quick">
          {(
            [
              ['pipelines', Workflow, 'flow'],
              ['arena', Layers3, 'split'],
              ['memory', BookOpen, 'notes'],
            ] as const
          ).map(([v, Icon, label]) => (
            <button key={v} type="button" onClick={() => go(v)}>
              <Icon />
              <span>
                {t('desk.' + label)}
                <small>{t('desk.' + label + 'Hint')}</small>
              </span>
              <ArrowUpRight />
            </button>
          ))}
        </div>
      </div>
    </main>
  );
}
export function Dialog({
  kind,
  close,
  add,
  settings,
}: {
  kind: 'settings' | 'search';
  close: () => void;
  add: () => void;
  settings: () => void;
}) {
  const { t, i18n } = useTranslation(),
    ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const providers = useAppStore((s) => s.providers),
    threads = useAppStore((s) => s.threads);
  const store = useAppStore.getState();
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    el?.querySelector('input')?.focus();
    return () => el?.close();
  }, []);
  async function login(provider: string) {
    setBusy(true);
    setError('');
    try {
      if ((await desktop?.login(provider)) === 'install') setError(t('desk.installHint'));
      else await refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    setBusy(true);
    setError('');
    try {
      await useAppStore.getState().refreshProviders();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const actions = [
    { id: 'add', label: t('sidebar.addProject'), icon: FolderPlus, run: add },
    {
      id: 'task',
      label: t('sidebar.newThread'),
      icon: Plus,
      run: () => (store.projects.length ? void store.selectThread(null) : add()),
    },
    { id: 'settings', label: t('desk.connections'), icon: Plug, run: settings },
    ...views.map(([id, key, icon]) => ({
      id,
      label: t(key),
      icon,
      run: () => store.setMainView(id),
    })),
    ...threads.map((th) => ({
      id: th.id,
      label: th.title + ' · ' + th.provider,
      icon: MessageSquare,
      run: () => void store.selectThread(th.id),
    })),
  ]
    .filter((x) => x.label.toLowerCase().includes(q.trim().toLowerCase()))
    .slice(0, 40);
  return (
    <dialog
      className="dialog"
      ref={ref}
      onCancel={close}
      aria-label={t(kind === 'settings' ? 'desk.connections' : 'nav.commandPalette')}
    >
      <div className="flex items-center justify-between p-4">
        {' '}
        <strong>{t(kind === 'settings' ? 'desk.connections' : 'nav.commandPalette')}</strong>
        <button type="button" aria-label={t('desk.close')} onClick={close}>
          <X />
        </button>
      </div>
      {kind === 'search' ? (
        <>
          <label className="rail-search">
            <Search />
            <input
              placeholder={t('desk.find')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && actions[0]) {
                  close();
                  actions[0].run();
                }
              }}
            />
          </label>
          <div className="results">
            {actions.map(({ id, label, run, icon: Icon }) => (
              <button
                type="button"
                key={id}
                onClick={() => {
                  close();
                  run();
                }}
              >
                <Icon />
                <span className="truncate">{label}</span>
              </button>
            ))}
            {!actions.length && t('desk.none')}
          </div>
        </>
      ) : (
        <div className="space-y-4 p-5 pt-0">
          <p className="muted">{t('desk.accounts')}</p>
          {providers.map((p) => (
            <div className="connection" key={p.provider}>
              <div className="flex justify-between">
                <strong>{t('providerNames.' + p.provider)}</strong>
                <span className={p.authenticated ? 'ready' : ''}>
                  {t(
                    !p.installed
                      ? 'composer.missing'
                      : p.authenticated
                        ? 'composer.ready'
                        : 'composer.checkLogin',
                  )}
                </span>
              </div>
              {desktop && p.provider !== 'mock' && !p.authenticated && (
                <button
                  className="primary"
                  type="button"
                  disabled={busy}
                  onClick={() => void login(p.provider)}
                >
                  {t(p.installed ? 'desk.login' : 'desk.install')}
                </button>
              )}
              <Limits provider={p.provider} />
              <AccountHistoryLine provider={p.provider} />
              {p.provider !== 'mock' && (p.authenticated || !desktop) && (
                <code>
                  {!p.authenticated
                    ? 'pnpm viber-desktop login ' + (p.provider === 'acp' ? 'gemini' : p.provider)
                    : p.version}
                </code>
              )}
            </div>
          ))}
          {error && <p role="alert">{error}</p>}
          <FallbackOrder />
          <PilotPanel />
          <label className="connection flex items-center justify-between">
            {t('desk.language')}
            <select
              value={i18n.language}
              onChange={(e) => {
                void i18n.changeLanguage(e.target.value);
                localStorage.setItem('viber-desktop.lang', e.target.value);
              }}
            >
              <option value="tr">Türkçe</option>
              <option value="en">English</option>
            </select>
          </label>
          <div className="flex items-center justify-between">
            <button
              className="primary"
              type="button"
              disabled={busy}
              onClick={() => void refresh()}
            >
              <RefreshCw className={busy ? 'animate-spin' : ''} />
              {t('memory.refresh')}
            </button>
            <button
              type="button"
              hidden={Boolean(desktop)}
              onClick={() => {
                close();
                store.logout();
              }}
            >
              {t('desk.logout')}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
