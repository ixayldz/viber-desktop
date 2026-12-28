import type { Item, Thread } from '@viber-desktop/contracts';
import { X } from 'lucide-react';
import { lazy, type PointerEvent, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type RightTab, useAppStore } from '../store/app-store';
import { Changes } from './changes';
import { PlanSteps } from './plan-steps';
import { PreviewPanel } from './preview-panel';
import { TaskTools } from './task-tools';
import { ThreadTransfer } from './thread-transfer';

const TerminalPanel = lazy(() => import('./terminal-panel'));
const tabs: RightTab[] = ['diff', 'terminal', 'preview', 'plan', 'info'];

export function RightPanel({
  activeThread: thread,
  items,
  close,
}: {
  activeThread: Thread;
  items: Item[];
  close: () => void;
}) {
  const { t } = useTranslation();
  const tab = useAppStore((s) => s.rightTab);
  const setRightTab = useAppStore((s) => s.setRightTab);
  const [width, setWidth] = useState(
    () => Number(localStorage.getItem('viber-desktop.panel')) || 0,
  );
  const plan = items.findLast((i) => i.type === 'plan');
  const { usage } = thread;
  const facts: Array<[string, string | undefined]> = [
    ['status', t(`status.${thread.status}`)],
    ['provider', t('providerNames.' + thread.provider)],
    ['model', thread.model],
    ['workspace', thread.workspace.path],
    ['branch', thread.workspace.branch],
    ['session', thread.providerSessionId],
    [
      'usage',
      `${usage.inputTokens ?? 0} ↑ ${usage.outputTokens ?? 0} ↓${usage.costUsd === undefined ? '' : ` · $${usage.costUsd.toFixed(4)}`}`,
    ],
  ];
  function drag(e: PointerEvent<HTMLHRElement>) {
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    let size = 0;
    const move = (ev: globalThis.PointerEvent) => {
      size = Math.round(Math.min(innerWidth * 0.7, Math.max(320, innerWidth - ev.clientX)));
      setWidth(size);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener(
      'pointerup',
      () => {
        bar.removeEventListener('pointermove', move);
        if (size) localStorage.setItem('viber-desktop.panel', String(size));
      },
      { once: true },
    );
  }
  return (
    <aside className="inspector" style={width ? { width } : undefined}>
      <hr onPointerDown={drag} />
      <div className="tabs" role="tablist">
        {tabs.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setRightTab(id)}
          >
            {t('rightPanel.' + id)}
          </button>
        ))}
        <button type="button" aria-label={t('desk.closePanel')} onClick={close}>
          <X />
        </button>
      </div>
      {tab === 'terminal' ? (
        <Suspense fallback={<div className="tab-body">…</div>}>
          <TerminalPanel threadId={thread.id} />
        </Suspense>
      ) : tab === 'preview' ? (
        <PreviewPanel threadId={thread.id} items={items} />
      ) : (
        <div className="tab-body">
          {tab === 'diff' && <Changes thread={thread} />}
          {tab === 'plan' &&
            (plan?.type === 'plan' ? (
              <PlanSteps steps={plan.steps} />
            ) : (
              <p className="muted">{t('rightPanel.noPlan')}</p>
            ))}
          {tab === 'info' && (
            <>
              <dl>
                {facts.map(
                  ([name, value]) =>
                    value && (
                      <div key={name}>
                        <dt>{t('rightPanel.fields.' + name)}</dt>
                        <dd>{value}</dd>
                      </div>
                    ),
                )}
              </dl>
              <TaskTools thread={thread} />
              {!thread.runId && ['idle', 'error', 'interrupted'].includes(thread.status) && (
                <ThreadTransfer thread={thread} items={items} />
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
}
