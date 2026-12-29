import type { ProviderId } from '@viber-desktop/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readPilot, setPilot, summarize } from '../lib/pilot';
import { useAppStore } from '../store/app-store';

export function AccountHistoryLine({ provider }: { provider: ProviderId }) {
  const { t } = useTranslation();
  const entry = useAppStore((s) => s.recent[provider]);
  const catalog = useAppStore((s) => s.modelsByProvider[provider]);
  return (
    <div className="muted">
      {catalog && <p>{t('app.catalog', { n: catalog.length })}</p>}
      <p>
        {entry?.success
          ? t('app.success', { time: new Date(entry.success).toLocaleString() })
          : t('app.unknown')}
      </p>
      {entry?.problem && <p role="status">{t('app.' + entry.problem)}</p>}
    </div>
  );
}
export function PilotPanel() {
  const { t } = useTranslation();
  const cursor = useAppStore((s) => s.headSeq);
  const [version, refresh] = useState(0);
  const [error, setError] = useState(false);
  let log: ReturnType<typeof readPilot> | undefined;
  try {
    log = readPilot();
  } catch {
    log = undefined;
  }
  function toggle(enabled: boolean) {
    try {
      setPilot(enabled, cursor);
      setError(false);
      refresh(version + 1);
    } catch {
      setError(true);
    }
  }
  return (
    <fieldset className="connection" data-testid="pilot">
      <legend>{t('app.metrics')}</legend>
      <label>
        <input type="checkbox" checked={log !== null} onChange={(e) => toggle(e.target.checked)} />{' '}
        {t('app.measure')}
      </label>
      <p className="muted">{t('app.explain')}</p>
      {(error || log === undefined) && <p role="alert">{t('app.storageError')}</p>}
      {log &&
        (['codex', 'claude', 'acp', 'mock'] as const).map((provider) => {
          const stats = summarize(log.samples.filter((s) => s.provider === provider));
          return stats.n ? (
            <p key={provider}>
              <strong>{t('providerNames.' + provider)}</strong> · {t('app.stats', stats)}
            </p>
          ) : null;
        })}
    </fieldset>
  );
}
