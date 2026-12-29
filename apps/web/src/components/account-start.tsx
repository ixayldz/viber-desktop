import type { ModelInfo, ProviderId, SystemHealth } from '@viber-desktop/contracts';
import {
  ArrowLeft,
  ArrowRight,
  Compass,
  LoaderCircle,
  Orbit,
  RefreshCw,
  Sparkle,
  Sun,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { desktop } from '../lib/desktop';
import { messageOf } from '../lib/error-text';
import { rpcClient, useAppStore } from '../store/app-store';
import { defaultNetwork, loadOptions, saveOptions } from './run-options';

const icons = { codex: Orbit, claude: Sun, acp: Sparkle };
export function AccountStart({ done }: { done: () => void }) {
  const { t } = useTranslation();
  const providers = useAppStore((s) => s.providers);
  const [health, setHealth] = useState<SystemHealth>();
  const connected = useAppStore((s) => s.connected);
  useEffect(() => {
    if (!connected) return;
    let active = true;
    void rpcClient
      .call<SystemHealth>('system.health')
      .then((h) => {
        if (active) setHealth(h);
      })
      .catch(() => {
        if (active) setHealth(undefined);
      });
    return () => {
      active = false;
    };
  }, [connected]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [list, setList] = useState<ModelInfo[]>([]);
  const selected = list[0]?.provider;
  async function check(id?: ProviderId) {
    if (busy) return;
    setBusy(id ?? 'refresh');
    setError('');
    try {
      const store = useAppStore.getState();
      if (!id) {
        await store.refreshProviders();
        setHealth(await rpcClient.call<SystemHealth>('system.health'));
        return;
      }
      const ready = () =>
        useAppStore
          .getState()
          .providers.some((p) => p.provider === id && p.installed && p.authenticated === true);
      if (!ready()) {
        if ((await desktop?.login(id)) === 'install') {
          setError(t('desk.installHint'));
          return;
        }
        await store.refreshProviders();
        if (!ready()) {
          setError(t('start.unverified'));
          return;
        }
      }
      await store.loadModels(id);
      const models = useAppStore.getState().modelsByProvider[id]?.filter((m) => m.provider === id);
      if (!models?.length) {
        setError(t('start.noModels'));
        return;
      }
      setList(models);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }
  function choose(provider: ProviderId, model?: string) {
    const saved = loadOptions();
    const same = saved.provider === provider;
    saveOptions({
      provider,
      model,
      policy: same ? saved.policy : 'supervised',
      network: same ? saved.network : defaultNetwork(provider),
      worktree: same ? saved.worktree : provider !== 'mock',
      team: [],
      ...(same && saved.model === model && saved.reasoningEffort
        ? { reasoningEffort: saved.reasoningEffort }
        : {}),
    });
    done();
  }
  return (
    <main className="account-start" data-testid="account-start">
      <header>
        <Compass /> Viber Desktop
      </header>
      <section>
        <small>{t('start.steps')}</small>
        <h1>{t(selected ? 'start.model' : 'start.account')}</h1>
        <p>
          {selected
            ? t('start.change', { name: t('providerNames.' + selected) })
            : t('start.intro')}
        </p>
        {selected ? (
          <>
            <div className="model-grid">
              {list.map((m) => (
                <button
                  type="button"
                  key={m.id}
                  data-testid="start-model"
                  title={m.description || m.id}
                  onClick={() => choose(m.provider, m.id)}
                >
                  <strong>{m.label}</strong>
                  <ArrowRight />
                </button>
              ))}
            </div>
            <button type="button" data-testid="start-back" onClick={() => setList([])}>
              <ArrowLeft />
              {t('start.back')}
            </button>
          </>
        ) : (
          <>
            {(['codex', 'claude', 'acp'] as const).map((id) => {
              const entry = providers.find((p) => p.provider === id);
              const Icon = icons[id];
              const ready = entry?.installed && entry.authenticated === true;
              return (
                <button
                  className="account-row"
                  type="button"
                  key={id}
                  data-testid={'start-' + id}
                  data-ready={!!ready}
                  disabled={!!busy || !entry}
                  onClick={() => void check(id)}
                >
                  <Icon />
                  <span>
                    <strong>{t('providerNames.' + id)}</strong>
                    {entry?.version && <small>{entry.version}</small>}
                    <span>
                      {!providers.length
                        ? t('start.checking')
                        : !entry
                          ? t('start.disabled')
                          : !entry.installed
                            ? t('composer.missing')
                            : ready
                              ? t('composer.ready')
                              : t('composer.checkLogin')}
                    </span>
                  </span>
                  {busy === id ? (
                    <LoaderCircle className="animate-spin" />
                  ) : (
                    entry && (
                      <b>
                        {t(ready ? 'start.next' : entry.installed ? 'desk.login' : 'desk.install')}
                        <ArrowRight />
                      </b>
                    )
                  )}
                </button>
              );
            })}
            {health && (
              <small role="status">
                Node {health.nodeVersion} ·{' '}
                {health.gitVersion ? 'Git ' + health.gitVersion : t('start.gitMissing')}
              </small>
            )}
            <footer>
              <button
                disabled={!!busy || !providers.some((p) => p.provider === 'mock')}
                type="button"
                data-testid="start-demo"
                onClick={() => choose('mock')}
              >
                {t('start.demo')}
              </button>
              <button type="button" disabled={!!busy} onClick={() => void check()}>
                <RefreshCw className={busy === 'refresh' ? 'animate-spin' : ''} />
                {t('start.refresh')}
              </button>
            </footer>
            {busy && busy !== 'refresh' && <p role="status">{t('start.wait')}</p>}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </section>
    </main>
  );
}
