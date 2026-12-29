import {
  type Item,
  isRefused,
  type KeptStatus,
  type Proof,
  type ProofCheck,
  type ProofRun,
  type ProofValue,
  type ProviderId,
  proofResult,
  type Teardown,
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
  Puzzle,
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

// One situation with the result of the old and of the new code. The person picks the right one.
function Choice({
  value,
  onChoose,
}: {
  value: ProofValue;
  onChoose?: ((right: string | null) => void) | undefined;
}) {
  const { t } = useTranslation();
  const [own, setOwn] = useState<string>();
  const { right, before, after } = value;
  const other = right !== undefined && right !== before && right !== after;
  return (
    <li data-tone={isRefused(value) ? 'bad' : right ? 'good' : 'open'} data-testid="proof-value">
      <p>{value.text}</p>
      <div className="proof-choice">
        {(
          [
            ['old', before],
            ['new', after],
          ] as const
        ).map(([side, result]) => (
          <button
            key={side}
            type="button"
            aria-pressed={right === result}
            disabled={!onChoose}
            title={value.command}
            onClick={() => onChoose?.(right === result ? null : result)}
          >
            <small>{t(`proof.values.${side}`)}</small>
            <strong>{result}</strong>
            <span>
              {right === result && <Check />} {t(`proof.values.${side}Right`)}
            </span>
          </button>
        ))}
        {own === undefined ? (
          (onChoose || other) && (
            <button
              type="button"
              className="other"
              aria-pressed={other}
              disabled={!onChoose}
              onClick={() => (other ? onChoose?.(null) : setOwn(''))}
            >
              <span>
                {other && <Check />} {t('proof.values.neither')}
                {other && <b>{right}</b>}
              </span>
            </button>
          )
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!own.trim()) return;
              onChoose?.(own.trim());
              setOwn(undefined);
            }}
          >
            <textarea
              // biome-ignore lint/a11y/noAutofocus: the person has just asked for this field.
              autoFocus
              rows={after.split('\n').length}
              aria-label={t('proof.values.rightOne')}
              placeholder={t('proof.values.example', { value: after.split('\n')[0] })}
              value={own}
              maxLength={300}
              onChange={(e) => setOwn(e.target.value)}
            />
            <button type="submit" disabled={!own.trim() || !onChoose}>
              {t('proof.values.save')}
            </button>
            <button type="button" onClick={() => setOwn(undefined)}>
              {t('proof.values.cancel')}
            </button>
          </form>
        )}
      </div>
    </li>
  );
}

// Which parts of the change can go without any check failing.
function Parts({ teardown }: { teardown: Teardown }) {
  const { t } = useTranslation();
  const { state, parts, caught, unnoticed, commands, unusable } = teardown;
  const open = parts - caught - unnoticed.length;
  return (
    <div data-testid="proof-teardown">
      <h4>
        {t('proof.teardown.title')}
        {state !== 'done' && ` · ${t(`proof.teardown.${state}`, { n: parts - open, all: parts })}`}
      </h4>
      <ul>
        {unnoticed.map((u) => (
          <Row
            key={`${u.path}:${u.line}:${u.code}`}
            icon={CircleHelp}
            tone="open"
            text={u.endLine > u.line ? `${u.path}:${u.line}-${u.endLine}` : `${u.path}:${u.line}`}
            pill={t('proof.teardown.unnoticed')}
          >
            <pre>{u.code}</pre>
          </Row>
        ))}
        {caught > 0 && (
          <Row
            icon={Check}
            tone="good"
            text={t('proof.teardown.caught', { n: caught, all: parts })}
          >
            <pre>{commands.join('\n')}</pre>
          </Row>
        )}
        {state !== 'running' && open > 0 && (
          <Row
            icon={CircleHelp}
            tone="plain"
            text={t(
              commands.length || state === 'stopped'
                ? 'proof.teardown.untried'
                : 'proof.teardown.nothing',
              { n: open },
            )}
          />
        )}
        {unusable.length > 0 && (
          <Row
            icon={CircleHelp}
            tone="plain"
            text={t('proof.teardown.unusable', { n: unusable.length })}
          >
            <pre>{unusable.join('\n')}</pre>
          </Row>
        )}
      </ul>
      {unnoticed.length > 0 && <small>{t('proof.teardown.explain')}</small>}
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
  const changed = (item.values ?? []).filter((v) => v.before !== v.after);
  const same = (item.values ?? []).filter((v) => v.before === v.after);
  const refused = changed.filter(isRefused);
  const undecided = changed.filter((v) => !v.right).length;
  const summary = (
    [
      ['undecided', undecided],
      ['refused', refused.length],
      ['proven', count('proven')],
      ['kept', count('kept')],
      ['open', item.open.length],
      ['broken', broken],
      ['unknown', unknown],
      ['unnoticed', item.teardown?.unnoticed.length ?? 0],
    ] as const
  )
    .filter(([, n]) => n)
    .map(([key, n]) => t(`proof.sum.${key}`, { n }));
  const tone: Tone =
    broken || refused.length
      ? 'bad'
      : running
        ? 'plain'
        : stopped ||
            unknown ||
            item.open.length ||
            undecided ||
            (!promises.length && !changed.length && !same.length) ||
            item.teardown?.unnoticed.length
          ? 'open'
          : 'good';
  const state = running ? t('proof.running') : stopped ? t('proof.stopped') : '';
  const lines = item.look.reduce((sum, l) => sum + l.endLine - l.line + 1, 0);

  const good = rows
    .filter((r) => r.result === 'kept' || r.result === 'proven')
    .map((r) => r.check.text);
  const keepable: Array<{ text: string; expect?: string }> = [
    ...good.map((text) => ({ text })),
    ...[...changed, ...same]
      .filter((v) => v.right || v.before === v.after)
      .map((v) => ({ text: v.text, expect: v.right ?? v.after })),
  ];
  const loose = kept
    ? keepable
        .filter(
          ({ text, expect }) =>
            !kept.checks.some(
              (c) =>
                c.text === text &&
                c.expect === expect &&
                c.set === item.childThreadId &&
                (!c.decision || c.decision.source === item.head),
            ),
        )
        .map((k) => k.text)
    : [];
  const replacing = kept?.checks.filter((c) => loose.includes(c.text)) ?? [];
  const projectId = source?.projectId;
  const canKeep = !running && !!projectId && keepable.length > 0;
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
  // True when the texts are kept and the person agreed that they run by themselves.
  async function keep(texts = loose) {
    if (!projectId) return false;
    let agreed = false;
    setSending(true);
    setError('');
    try {
      const status = await rpcClient.call<KeptStatus>('proof.keep', {
        threadId: item.threadId,
        itemId: item.id,
        texts,
        reason,
        revision: kept?.revision,
      });
      setKept(status);
      setReason('');
      agreed = await confirmTrust(projectId, t('composer.trust'), source?.provider === 'mock');
    } catch (e) {
      setError(messageOf(e));
      await rpcClient
        .call<KeptStatus>('proof.kept', { projectId })
        .then(setKept)
        .catch(() => {});
    }
    setSending(false);
    return agreed;
  }
  async function decide(text: string, right: string | null) {
    setError('');
    try {
      const params = { threadId: item.threadId, itemId: item.id, text, right };
      await rpcClient.call('proof.decide', params);
    } catch (e) {
      setError(messageOf(e));
    }
  }
  async function fix() {
    // A refused result becomes a rule first. Then it also measures the fix itself.
    const rules = refused.map((v) => v.text).filter((text) => loose.includes(text));
    if (rules.length && !(await keep(rules))) return;
    setSending(true);
    setError('');
    try {
      const demo = source?.provider === 'mock';
      if (
        refused.length &&
        projectId &&
        !(await confirmTrust(projectId, t('composer.trust'), demo))
      )
        return setSending(false);
      await rpcClient.call('proof.fix', { threadId: item.threadId, itemId: item.id });
    } catch (e) {
      setError(messageOf(e));
    }
    setSending(false);
  }
  const tearing = item.teardown?.state === 'running';
  async function tearDown() {
    // What once needed a yes outside the sandbox is going to run many times.
    const outside = item.checks.filter((c) => good.includes(c.text) && !c.sandboxed);
    const values = (item.values ?? []).filter((v) => !isRefused(v) && !v.sandboxed);
    const commands = [...new Set([...outside, ...values].map((c) => c.command))];
    if (
      commands.length &&
      !window.confirm([t('proof.teardown.confirm'), '', ...commands].join('\n'))
    )
      return;
    setSending(true);
    setError('');
    try {
      if (
        projectId &&
        (await confirmTrust(projectId, t('composer.trust'), source?.provider === 'mock'))
      )
        await rpcClient.call('proof.teardown', { threadId: item.threadId, itemId: item.id });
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
      {changed.length + same.length > 0 && (
        <>
          <h4>{t('proof.values.title')}</h4>
          <ul>
            {changed.map((v) => (
              <Choice
                key={v.text}
                value={v}
                onChoose={
                  running || !latest || sending ? undefined : (right) => void decide(v.text, right)
                }
              />
            ))}
            {same.length > 0 && (
              <Row icon={Check} tone="plain" text={t('proof.values.same', { n: same.length })}>
                <ul>
                  {same.map((v) => (
                    <Row key={v.text} icon={Check} tone="plain" text={v.text} pill={v.after}>
                      <pre>{v.command}</pre>
                    </Row>
                  ))}
                </ul>
              </Row>
            )}
          </ul>
          {refused.length > 0 && latest && <small>{t('proof.values.hint')}</small>}
        </>
      )}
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
      {item.teardown && <Parts teardown={item.teardown} />}
      {approvals?.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}
      <footer>
        {broken + refused.length > 0 && latest && !running && source?.policy !== 'read_only' && (
          <button
            type="button"
            className="primary"
            data-testid="proof-fix"
            disabled={
              sending ||
              source?.status !== 'idle' ||
              tearing ||
              (refused.length > 0 && !kept) ||
              (replacing.some((c) => refused.some((v) => v.text === c.text)) && !reason.trim())
            }
            onClick={() => void fix()}
          >
            {t('proof.fix', { n: broken + refused.length })}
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
        {tearing ? (
          <button
            type="button"
            data-testid="proof-teardown-stop"
            onClick={() =>
              void rpcClient
                .call('proof.stopTeardown', { threadId: item.threadId, itemId: item.id })
                .catch((e) => setError(messageOf(e)))
            }
          >
            <Loader /> {t('proof.teardown.stop')}
          </button>
        ) : (
          good.length + changed.length + same.length > 0 &&
          !running &&
          latest &&
          tester &&
          tester.status !== 'archived' && (
            <button
              type="button"
              data-testid="proof-teardown-start"
              title={t('proof.teardown.hint')}
              disabled={sending}
              onClick={() => void tearDown()}
            >
              <Puzzle /> {t(item.teardown ? 'proof.teardown.again' : 'proof.teardown.start')}
            </button>
          )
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
    return (
      i.checks.length + i.open.length + (i.values?.length ?? 0) > 0 &&
      !['error', 'interrupted'].includes(status)
    );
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
