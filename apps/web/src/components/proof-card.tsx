import {
  type Item,
  type KeptStatus,
  type Proof,
  type ProofCheck,
  type ProofRun,
  type ProviderId,
  proofResult,
  type Thread,
} from '@viber-desktop/contracts';
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleHelp,
  Eye,
  Loader,
  type LucideIcon,
  Pin,
  ShieldCheck,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { confirmTrust } from '../lib/trust';
import { rpcClient, useAppStore } from '../store/app-store';
import { ApprovalCard } from './approval-card';
import { useModelLabel } from './run-options';

const busy = ['preparing', 'running', 'awaiting_approval'];
type Tone = 'good' | 'bad' | 'open' | 'plain';

function Row({
  icon: Icon,
  tone,
  text,
  hint,
  pill,
  children,
}: {
  icon: LucideIcon;
  tone: Tone;
  text: ReactNode;
  hint?: ReactNode;
  pill?: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li data-tone={tone}>
      <button
        type="button"
        disabled={!children}
        aria-expanded={children ? open : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon />
        <span>
          {text}
          {hint && <small>{hint}</small>}
        </span>
        {pill && <em>{pill}</em>}
        {children && <ChevronRight className={open ? 'turned' : ''} />}
      </button>
      {open && children}
    </li>
  );
}
function Run({ title, run }: { title: string; run: ProofRun }) {
  const { t } = useTranslation();
  const end = run.timedOut ? t('proof.timedOut') : t('proof.exit', { code: run.exitCode ?? '–' });
  return (
    <>
      <small>
        {title} · {end}
      </small>
      {run.output.trim() && <pre>{run.output.trim()}</pre>}
    </>
  );
}
function Measured({ check }: { check: ProofCheck }) {
  const { t } = useTranslation();
  return (
    <div className="proof-runs">
      <code>{check.command}</code>
      <Run title={t('proof.oldCode')} run={check.before} />
      <Run title={t('proof.newCode')} run={check.after} />
    </div>
  );
}

// What was proven about the work of a turn. Every result was measured, not claimed by a model.
export function ProofCard({ item }: { item: Item & Proof }) {
  const { t } = useTranslation();
  const label = useModelLabel();
  const source = useAppStore((s) => s.threads.find((x) => x.id === item.threadId));
  const tester = useAppStore((s) => s.threads.find((x) => x.id === item.childThreadId));
  const approvals = useAppStore((s) => s.pendingApprovalsByThread[item.childThreadId]);
  const lastTurn = useAppStore((s) => s.turnsByThread[item.threadId]?.at(-1)?.id);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [kept, setKept] = useState<KeptStatus>();
  const [reason, setReason] = useState('');
  const running = !!tester && busy.includes(tester.status);
  const stopped = !!tester && ['error', 'interrupted'].includes(tester.status);
  const latest = lastTurn === item.turnId;

  const rows = item.checks.map((check) => ({ check, result: proofResult(check) }));
  const promises = rows.filter((r) => r.check.kind === 'promise');
  const attacks = rows.filter((r) => r.check.kind === 'attack');
  const held = attacks.filter((r) => r.result === 'proven' || r.result === 'kept');
  const unknown = rows.filter((r) => r.result === 'unknown').length;
  const broken = rows.filter((r) => r.result === 'broken').length;
  const count = (result: string) => promises.filter((r) => r.result === result).length;
  const summary = (
    [
      ['proven', count('proven')],
      ['kept', count('kept')],
      ['open', item.open.length],
      ['broken', broken],
      ['unknown', unknown],
    ] as const
  )
    .filter(([, n]) => n)
    .map(([key, n]) => t(`proof.sum.${key}`, { n }));
  const tone: Tone = broken
    ? 'bad'
    : running
      ? 'plain'
      : stopped || unknown || item.open.length || !promises.length
        ? 'open'
        : 'good';
  const state = running ? t('proof.running') : stopped ? t('proof.stopped') : '';
  const lines = item.look.reduce((sum, l) => sum + l.endLine - l.line + 1, 0);

  const good = rows
    .filter((r) => r.result === 'kept' || r.result === 'proven')
    .map((r) => r.check.text);
  const loose = kept
    ? good.filter(
        (text) =>
          !kept.checks.some(
            (c) =>
              c.text === text &&
              c.set === item.childThreadId &&
              (!c.decision || c.decision.source === item.head),
          ),
      )
    : [];
  const replacing = kept?.checks.filter((c) => loose.includes(c.text)) ?? [];
  const projectId = source?.projectId;
  const canKeep = !running && !!projectId && good.length > 0;
  useEffect(() => {
    if (!canKeep) return;
    let active = true;
    setKept(undefined);
    rpcClient
      .call<KeptStatus>('proof.kept', { projectId })
      .then((status) => {
        if (active) setKept(status);
      })
      // Without the list the button stays away.
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [canKeep, projectId]);
  async function keep() {
    if (!projectId) return;
    setSending(true);
    setError('');
    try {
      const status = await rpcClient.call<KeptStatus>('proof.keep', {
        threadId: item.threadId,
        itemId: item.id,
        texts: loose,
        reason,
        revision: kept?.revision,
      });
      setKept(status);
      setReason('');
      await confirmTrust(projectId, t('composer.trust'), source?.provider === 'mock');
    } catch (e) {
      setError(messageOf(e));
      await rpcClient
        .call<KeptStatus>('proof.kept', { projectId })
        .then(setKept)
        .catch(() => {});
    }
    setSending(false);
  }
  async function fix() {
    setSending(true);
    setError('');
    try {
      await rpcClient.call('proof.fix', { threadId: item.threadId, itemId: item.id });
    } catch (e) {
      setError(messageOf(e));
    }
    setSending(false);
  }
  const row = ({ check, result }: (typeof rows)[number]) => (
    <Row
      key={check.text}
      icon={result === 'unknown' ? CircleHelp : result === 'broken' ? X : Check}
      tone={
        result === 'unknown'
          ? 'open'
          : result === 'broken'
            ? 'bad'
            : result === 'proven'
              ? 'good'
              : 'plain'
      }
      text={check.text}
      pill={t(
        result === 'broken' && check.before.exitCode === 0
          ? 'proof.pill.lost'
          : `proof.pill.${result}`,
      )}
    >
      <Measured check={check} />
    </Row>
  );
  return (
    <section
      className="proof"
      data-testid="proof-card"
      data-tone={tone}
      aria-label={t('proof.title')}
    >
      <header>
        <ShieldCheck />
        <span>
          <strong>{t('proof.title')}</strong>
          <small>
            {source && tester && t('proof.by', { writer: label(source), tester: label(tester) })}
          </small>
        </span>
        <em>
          {running && <Loader />}
          {[state, ...summary].filter(Boolean).join(' · ') || t('proof.nothing')}
        </em>
      </header>
      {(promises.length > 0 || item.open.length > 0) && (
        <>
          <h4>{t('proof.promises')}</h4>
          <ul>
            {promises.map(row)}
            {item.open.map(({ text, reason }) => (
              <Row
                key={text}
                icon={CircleHelp}
                tone="open"
                text={text}
                hint={reason}
                pill={t('proof.pill.open')}
              />
            ))}
          </ul>
        </>
      )}
      {attacks.length > 0 && (
        <>
          <h4>{t('proof.attacks')}</h4>
          <ul>
            {attacks.filter((r) => r.result === 'broken' || r.result === 'unknown').map(row)}
            {held.length > 0 && (
              <Row icon={Check} tone="good" text={t('proof.held', { n: held.length })}>
                <ul>{held.map(row)}</ul>
              </Row>
            )}
          </ul>
        </>
      )}
      {item.look.length > 0 && (
        <>
          <h4>{t('proof.look', { n: lines, all: item.lines })}</h4>
          <ul>
            {item.look.map((l) => (
              <Row
                key={`${l.path}:${l.line}`}
                icon={Eye}
                tone="plain"
                text={l.why}
                hint={
                  l.endLine > l.line ? `${l.path}:${l.line}-${l.endLine}` : `${l.path}:${l.line}`
                }
              >
                <pre>{l.code}</pre>
              </Row>
            ))}
          </ul>
        </>
      )}
      {approvals?.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}
      <footer>
        {broken > 0 && latest && !running && source?.policy !== 'read_only' && (
          <button
            type="button"
            className="primary"
            data-testid="proof-fix"
            disabled={sending || source?.status !== 'idle'}
            onClick={() => void fix()}
          >
            {t('proof.fix', { n: broken })}
          </button>
        )}
        {canKeep && loose.length > 0 && (
          <>
            <label>
              {replacing.length > 0 && (
                <small>
                  {t('proof.replace')} {replacing.map((c) => c.text).join(' · ')}
                </small>
              )}
              <input
                aria-label={t('proof.reason')}
                placeholder={t('proof.reason')}
                value={reason}
                maxLength={400}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <button
              type="button"
              data-testid="proof-keep"
              title={t('proof.keepHint')}
              disabled={sending || (replacing.length > 0 && !reason.trim())}
              onClick={() => void keep()}
            >
              <Pin /> {t('proof.keep', { n: loose.length })}
            </button>
          </>
        )}
        {canKeep && kept && !loose.length && (
          <small data-testid="proof-kept">{t('proof.keptAll')}</small>
        )}
        {tester && (
          <button
            type="button"
            onClick={() => void useAppStore.getState().selectThread(item.childThreadId)}
          >
            {t('proof.open')} <ArrowUpRight />
          </button>
        )}
        {lastTurn && !latest && <small>{t('proof.old')}</small>}
        {error && <p role="alert">{error}</p>}
      </footer>
    </section>
  );
}

// Offers to have finished work tested by a model that did not write it.
export function ProofBar({ thread, items }: { thread: Thread; items: Item[] }) {
  const { t } = useTranslation();
  const lastTurn = useAppStore((s) => s.turnsByThread[thread.id]?.at(-1));
  const threads = useAppStore((s) => s.threads);
  const providers = useAppStore((s) => s.providers);
  const [choice, setChoice] = useState<ProviderId>();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const testers = providers
    .filter(
      (p) =>
        p.installed &&
        p.authenticated === true &&
        (p.provider === 'mock') === (thread.provider === 'mock'),
    )
    .map((p) => p.provider)
    // Another company's model is less likely to share the blind spots of the author.
    .sort((a, b) => Number(a === thread.provider) - Number(b === thread.provider));
  const tester = choice ?? testers[0];
  // One that ended early or without a result may be tried again.
  const tested = items.some((i) => {
    if (i.type !== 'proof' || i.turnId !== lastTurn?.id) return false;
    const status = threads.find((x) => x.id === i.childThreadId)?.status ?? '';
    if (busy.includes(status)) return true;
    return i.checks.length + i.open.length > 0 && !['error', 'interrupted'].includes(status);
  });
  if (
    thread.status !== 'idle' ||
    thread.workspace.mode !== 'worktree' ||
    thread.role ||
    thread.runId ||
    lastTurn?.status !== 'completed' ||
    tested ||
    !tester ||
    !items.some((i) => i.type === 'file_change')
  )
    return null;
  async function start() {
    setStarting(true);
    setError('');
    try {
      if (thread.provider === 'mock' || (await confirmTrust(thread.projectId, t('composer.trust'))))
        await rpcClient.call('proof.start', { threadId: thread.id, provider: tester });
    } catch (e) {
      setError(messageOf(e));
    }
    setStarting(false);
  }
  return (
    <section className="proof-bar" data-testid="proof-bar" aria-label={t('proof.title')}>
      <ShieldCheck />
      <span title={t('proof.hint')}>{t('proof.offer')}</span>
      <select
        aria-label={t('proof.tester')}
        value={tester}
        disabled={starting}
        onChange={(e) => setChoice(e.target.value as ProviderId)}
      >
        {testers.map((id) => (
          <option key={id} value={id}>
            {t('proof.with', { name: t('providerNames.' + id) })}
          </option>
        ))}
      </select>
      <button
        type="button"
        data-testid="proof-start"
        title={t('proof.hint')}
        disabled={starting}
        onClick={() => void start()}
      >
        {t('proof.start')}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
