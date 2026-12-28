import type { ProviderId, UsageWindow } from '@viber-desktop/contracts';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../store/app-store';

function useWords() {
  const { t, i18n } = useTranslation();
  return {
    t,
    name: ({ minutes }: UsageWindow) =>
      minutes === 10080
        ? t('limits.week')
        : minutes
          ? t('limits.hours', { n: Math.round(minutes / 60) })
          : t('limits.other'),
    // The day only matters when it is not today.
    reset: (at: number) => {
      const date = new Date(at);
      const today = date.toDateString() === new Date().toDateString();
      return date.toLocaleString(i18n.language, {
        ...(today ? {} : { weekday: 'short', day: 'numeric', month: 'short' }),
        hour: '2-digit',
        minute: '2-digit',
      });
    },
  };
}
export function Limits({ provider }: { provider: ProviderId }) {
  const windows = useAppStore((s) => s.limits[provider]);
  const { t, name, reset } = useWords();
  if (provider === 'mock' || !windows) return null;
  if (!windows.length) return <p className="muted">{t('limits.unknown')}</p>;
  return windows.map((w) => {
    const left = Math.round(100 - w.usedPercent);
    return (
      <div className="limit" key={w.minutes ?? 0}>
        <span>{name(w)}</span>
        <meter min={0} max={100} low={15} high={40} optimum={100} value={left} />
        <span>
          {t('limits.left', { left })}
          {w.resetsAt && ` · ${t('limits.reset', { time: reset(w.resetsAt) })}`}
        </span>
      </div>
    );
  });
}
// Tells the person before they send, not after the provider refused.
export function LimitNote({ provider }: { provider: ProviderId }) {
  const windows = useAppStore((s) => s.limits[provider]);
  const { t, name, reset } = useWords();
  const tight = windows
    ?.filter((w) => w.usedPercent >= 90 && (!w.resetsAt || w.resetsAt > Date.now()))
    .sort((a, b) => b.usedPercent - a.usedPercent)[0];
  if (!tight) return null;
  return (
    <p className="limit-note" role="status">
      {t(tight.usedPercent >= 100 ? 'limits.empty' : 'limits.tight', {
        provider: t(`providerNames.${provider}`),
        window: name(tight).toLowerCase(),
        left: Math.round(100 - tight.usedPercent),
      })}{' '}
      {tight.resetsAt && t('limits.resetAt', { time: reset(tight.resetsAt) })}
    </p>
  );
}
