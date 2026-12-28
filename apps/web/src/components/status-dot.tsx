import type { ThreadStatus } from '@viber-desktop/contracts';
import { useTranslation } from 'react-i18next';

const STATUS_COLOR_MAP: Record<ThreadStatus, string> = {
  preparing: 'bg-amber-400',
  idle: 'bg-emerald-500',
  running: 'bg-blue-500 animate-pulse',
  awaiting_approval: 'bg-orange-500',
  awaiting_review: 'bg-purple-500',
  error: 'bg-red-500',
  interrupted: 'bg-red-400',
  archived: 'bg-zinc-600',
};

export function StatusDot({ status }: { status: ThreadStatus }) {
  const { t } = useTranslation();
  return (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${STATUS_COLOR_MAP[status]}`}
      role="img"
      aria-label={t('status.' + status)}
    />
  );
}
