import type { Thread } from '@viber-desktop/contracts';
import { ArrowUpRight, Bot } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../store/app-store';
import { ApprovalCard } from './approval-card';
import { useModelLabel } from './run-options';
import { StatusDot } from './status-dot';

const busy = ['preparing', 'running', 'awaiting_approval'];
// A worker in the conversation of its lead. Its requests can be answered here.
export function WorkerCard({ threadId, title }: { threadId?: string; title: string }) {
  const { t } = useTranslation();
  const label = useModelLabel();
  const thread = useAppStore((s) => s.threads.find((x) => x.id === threadId));
  const approvals = useAppStore((s) => s.pendingApprovalsByThread[threadId ?? '']);
  const open = useAppStore((s) => s.selectThread);
  return (
    <div className="worker" data-testid="worker-card">
      <button type="button" disabled={!thread} onClick={() => void open(threadId ?? null)}>
        <Bot />
        <span>
          <strong>{title}</strong>
          {thread && <small>{label(thread)}</small>}
        </span>
        {thread && (
          <em>
            <StatusDot status={thread.status} />
            {t('status.' + thread.status)}
          </em>
        )}
        {thread && <ArrowUpRight />}
      </button>
      {approvals?.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}
    </div>
  );
}
// Stays above the input while workers run, so their state is visible without scrolling.
export function TeamStrip({ lead }: { lead: Thread }) {
  const { t } = useTranslation();
  const label = useModelLabel();
  const threads = useAppStore((s) => s.threads);
  const open = useAppStore((s) => s.selectThread);
  const parent = lead.role === 'worker' && threads.find((x) => x.id === lead.parentId);
  if (parent)
    return (
      <div className="team-strip">
        <button type="button" onClick={() => void open(parent.id)}>
          ← {t(lead.origin === 'proof' ? 'proof.back' : 'team.back')}: {parent.title}
        </button>
      </div>
    );
  const active = threads.filter(
    (x) => x.parentId === lead.id && x.role === 'worker' && busy.includes(x.status),
  );
  if (!active.length) return null;
  return (
    <div className="team-strip" data-testid="team-strip">
      {active.map((w) => (
        <button key={w.id} type="button" onClick={() => void open(w.id)}>
          <StatusDot status={w.status} />
          {w.title} <small>{label(w)}</small>
        </button>
      ))}
    </div>
  );
}
