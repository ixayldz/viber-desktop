import type { Item, Thread } from '@viber-desktop/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../store/app-store';

// Shows that the model is still at work, on what, and for how long.
export function WorkingLine({ thread, items }: { thread: Thread; items: Item[] }) {
  const { t } = useTranslation();
  const turn = useAppStore((s) => s.turnsByThread[thread.id]?.at(-1));
  const active = ['running', 'preparing', 'awaiting_approval'].includes(thread.status);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  if (!active) return null;
  const plan = items.findLast((i) => i.type === 'plan');
  const step =
    plan?.type === 'plan' ? plan.steps.find((s) => s.status === 'in_progress') : undefined;
  const seconds = turn ? Math.max(0, Math.floor((now - turn.startedAt) / 1000)) : 0;
  const time = seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} dk ${seconds % 60} s`;
  return (
    <p className="working" role="status">
      <i />
      {thread.status === 'awaiting_approval'
        ? t('status.awaiting_approval')
        : step?.text || t('status.' + thread.status)}
      <small>{turn && time}</small>
    </p>
  );
}
