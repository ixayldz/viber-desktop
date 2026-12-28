import {
  type ApprovalRequest,
  type Item,
  type ProviderId,
  QUOTA_EXHAUSTED,
  type Thread,
} from '@viber-desktop/contracts';
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronRight,
  CircleDot,
  Copy,
  FileCode2,
  FileText,
  Globe,
  Info,
  ListChecks,
  Loader,
  type LucideIcon,
  Pencil,
  Play,
  ShieldCheck,
  Terminal as TerminalIcon,
  Wrench,
} from 'lucide-react';
import {
  type ComponentProps,
  isValidElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown, { defaultUrlTransform, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { draftOf, keepDraft } from '../lib/drafts';
import { errorText, messageOf } from '../lib/error-text';
import { filePath, isFileUrl } from '../lib/file-link';
import { toolLabel } from '../lib/tool-name';
import { rpcClient, useAppStore } from '../store/app-store';
import { ApprovalCard } from './approval-card';
import { Code } from './code';
import { FileViewer } from './file-viewer';
import { PlanSteps } from './plan-steps';
import { ProofCard } from './proof-card';
import { WorkerCard } from './team-view';
import { UploadedImage } from './uploaded-image';

const ownIcons = { browser: Globe, runner: Play, proof: ShieldCheck };
// One line that opens to show details. Keeps the conversation readable while tools run.
function Step({
  icon: Icon,
  label,
  badge,
  bad,
  open: initial = false,
  children,
}: {
  icon: LucideIcon;
  label: ReactNode;
  badge?: ReactNode;
  bad?: boolean;
  open?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState<boolean>();
  const shown = open ?? initial;
  return (
    <div className={bad ? 'step bad' : 'step'}>
      <button
        type="button"
        disabled={!children}
        aria-expanded={children ? shown : undefined}
        onClick={() => setOpen(!shown)}
      >
        <Icon />
        <span>{label}</span>
        {badge}
        {children && <ChevronRight className={shown ? 'turned' : ''} />}
      </button>
      {shown && children}
    </div>
  );
}
// Goes back to the point before a message. The task as it is now stays, the copy gets the text.
function EditMessage({ item }: { item: Item }) {
  const { t } = useTranslation();
  const thread = useAppStore((s) => s.threads.find((x) => x.id === item.threadId));
  const turn = useAppStore((s) =>
    s.turnsByThread[item.threadId]?.find((x) => x.id === item.turnId),
  );
  // A message sent while the model worked has no point of its own to go back to.
  const first = useAppStore(
    (s) =>
      s.itemsByThread[item.threadId]?.find(
        (x) => x.turnId === item.turnId && x.type === 'user_message',
      )?.id === item.id,
  );
  const [busy, setBusy] = useState(false);
  const ready = thread && ['idle', 'interrupted', 'error'].includes(thread.status);
  if (!ready || !turn || !first || thread.runId || thread.role) return null;
  async function go() {
    setBusy(true);
    try {
      const copy = await rpcClient.call<Thread>('thread.fork', {
        threadId: item.threadId,
        beforeTurnId: item.turnId,
      });
      if (turn) keepDraft(copy.id, draftOf(turn.input));
      await useAppStore.getState().selectThread(copy.id);
    } catch (e) {
      alert(messageOf(e));
    }
    setBusy(false);
  }
  return (
    <button
      type="button"
      className="edit"
      disabled={busy}
      aria-label={t('timeline.edit')}
      title={t(
        thread.workspace.mode === 'worktree' ? 'timeline.editHint' : 'timeline.editHintLocal',
      )}
      onClick={() => void go()}
    >
      <Pencil />
    </button>
  );
}
// Sends the last message again. Offered only while the failure is the end of the conversation.
function Retry({ item }: { item: Item }) {
  const { t } = useTranslation();
  const last = useAppStore((s) => s.itemsByThread[item.threadId]?.at(-1)?.id === item.id);
  const turn = useAppStore((s) => s.turnsByThread[item.threadId]?.at(-1));
  const thread = useAppStore((s) => s.threads.find((x) => x.id === item.threadId));
  const providers = useAppStore((s) => s.providers);
  const send = useAppStore((s) => s.sendTurn);
  const [busy, setBusy] = useState(false);
  if (!last || !thread || thread.status !== 'error' || turn?.id !== item.turnId) return null;
  // Without quota the same model fails again, so another one takes over the conversation.
  const empty = item.type === 'error' && item.message === QUOTA_EXHAUSTED;
  const others = providers.filter(
    (p) => p.provider !== thread.provider && p.provider !== 'mock' && p.authenticated,
  );
  const again = async (provider?: ProviderId) => {
    setBusy(true);
    try {
      if (provider)
        await rpcClient.call('thread.configure', {
          threadId: item.threadId,
          provider,
          model: null,
          reasoningEffort: null,
        });
      await send(item.threadId, turn.input);
    } catch (e) {
      alert(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <>
      {empty &&
        !thread.runId &&
        !thread.role &&
        others.map(({ provider }) => (
          <button
            key={provider}
            type="button"
            className="chip"
            disabled={busy}
            onClick={() => void again(provider)}
          >
            {t('timeline.continueWith', { provider: t(`providerNames.${provider}`) })}
          </button>
        ))}
      <button type="button" className="chip" disabled={busy} onClick={() => void again()}>
        {t('timeline.retry')}
      </button>
    </>
  );
}
// Colors and cursor moves of a terminal.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the escape character is the point.
const codes = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-_])/g;
function Output({ text: raw }: { text: string }) {
  const { t } = useTranslation();
  const text = raw.replace(codes, '');
  const [all, setAll] = useState(false);
  const lines = text.split('\n');
  const long = lines.length > 40;
  return (
    <>
      <pre>
        {long && !all ? [...lines.slice(0, 20), '…', ...lines.slice(-20)].join('\n') : text}
      </pre>
      {long && (
        <button type="button" className="more" onClick={() => setAll(!all)}>
          {all ? t('timeline.collapse') : t('timeline.showAll', { lines: lines.length })}
        </button>
      )}
    </>
  );
}
function CopyButton({ text }: { text: () => string }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <button
      type="button"
      className="copy"
      aria-label={t(done ? 'timeline.copied' : 'timeline.copy')}
      title={t(done ? 'timeline.copied' : 'timeline.copy')}
      onClick={() => void navigator.clipboard.writeText(text()).then(() => setDone(true))}
    >
      {done ? <Check /> : <Copy />}
    </button>
  );
}
function CodeBlock({ node: _, children, ...props }: ComponentProps<'pre'> & ExtraProps) {
  const ref = useRef<HTMLPreElement>(null);
  const code = isValidElement<ComponentProps<'code'>>(children) ? children.props : undefined;
  const lang = /language-(\S+)/.exec(code?.className ?? '')?.[1];
  return (
    <div className="code">
      <pre ref={ref} {...props}>
        {lang && typeof code?.children === 'string' ? (
          <code>
            <Code text={code.children.replace(/\n$/, '')} name={lang} />
          </code>
        ) : (
          children
        )}
      </pre>
      <CopyButton text={() => ref.current?.textContent?.replace(/\n$/, '') ?? ''} />
    </div>
  );
}
// Links from a model never replace the app itself. Links to files show the file.
function Link({ node: _, children, ...props }: ComponentProps<'a'> & ExtraProps) {
  const thread = useAppStore((s) => s.threads.find((x) => x.id === s.selectedThreadId));
  const path = props.href && filePath(props.href, thread?.workspace.path ?? '');
  const [open, setOpen] = useState(false);
  if (path && thread)
    return (
      <>
        <button type="button" className="file-link" title={path} onClick={() => setOpen(true)}>
          {children}
        </button>
        {open && <FileViewer thread={thread} path={path} onClose={() => setOpen(false)} />}
      </>
    );
  if (path === '') return <span title={props.href}>{children}</span>;
  return (
    <a {...props} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}
const plain = (value: unknown) =>
  typeof value === 'string' ? value : JSON.stringify(value, null, 2);

// What the tool worked on, so the line says more than the name of the tool.
function targetOf(input: unknown) {
  if (!input || typeof input !== 'object') return '';
  const { path, pattern, url, query, skill } = input as Record<string, unknown>;
  const found = [pattern, path, url, query, skill].find((v) => typeof v === 'string' && v);
  return typeof found === 'string' ? found : '';
}

export function ItemCard({
  item,
  pendingApprovals,
}: {
  item: Item;
  pendingApprovals: ApprovalRequest[];
}) {
  const { t } = useTranslation();
  const running = item.status === 'started';

  switch (item.type) {
    case 'user_message':
      return (
        <div className="said" data-testid="item-user-message">
          <EditMessage item={item} />
          {item.images?.map((id) => (
            <UploadedImage key={id} id={id} />
          ))}
          {item.files?.map((name) => (
            <span key={name} className="attached">
              <FileText /> {name}
            </span>
          ))}
          <p>{item.text}</p>
        </div>
      );
    case 'agent_message':
      return (
        <div className="prose" data-testid="item-agent-message">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{ pre: CodeBlock, a: Link }}
            urlTransform={(url) => (isFileUrl(url) ? url : defaultUrlTransform(url))}
          >
            {item.text}
          </ReactMarkdown>
          {running ? <span className="caret" /> : <CopyButton text={() => item.text} />}
        </div>
      );
    case 'reasoning':
      return (
        <Step icon={CircleDot} label={t('timeline.reasoning')}>
          <pre>{item.text}</pre>
        </Step>
      );
    case 'command': {
      const failed = item.exitCode !== undefined && item.exitCode !== 0;
      return (
        <Step
          icon={running ? Loader : TerminalIcon}
          label={<code>{item.command}</code>}
          bad={failed}
          open={running || failed}
          badge={
            <>
              {item.check && <span className="sandboxed">{t('timeline.check')}</span>}
              {item.sandboxed && (
                <span className="sandboxed" title={t('sandbox.badgeHint')}>
                  {t('sandbox.badge')}
                </span>
              )}
              {failed && <em>{t('timeline.exitCode', { code: item.exitCode })}</em>}
            </>
          }
        >
          {item.output || item.command.includes('\n') ? (
            <>
              {item.command.includes('\n') && <pre>{item.command}</pre>}
              {item.output && <Output text={item.output} />}
            </>
          ) : undefined}
        </Step>
      );
    }
    case 'file_change':
      return (
        <div className="step">
          {item.changes.map((c) => (
            <button
              key={`${c.kind}-${c.path}`}
              type="button"
              title={t('timeline.showDiff')}
              onClick={() =>
                window.dispatchEvent(new CustomEvent('inspect-task', { detail: 'diff' }))
              }
            >
              <FileCode2 />
              <span>
                {t('change.' + c.kind)} <code>{c.path}</code>
              </span>
            </button>
          ))}
        </div>
      );
    case 'tool_call': {
      const target = item.server ? '' : targetOf(item.input);
      const named = item.server ? toolLabel(t, item.server, item.tool, item.input) : undefined;
      const step = (
        <Step
          icon={running ? Loader : named?.kind ? ownIcons[named.kind] : Wrench}
          bad={item.status === 'failed'}
          label={
            named ? (
              <>
                {named.label} {named.detail && <code>{named.detail}</code>}
              </>
            ) : target ? (
              <>
                {item.tool} <code>{target}</code>
              </>
            ) : (
              t(item.readOnly ? 'timeline.readOnlyTool' : 'timeline.toolCall', {
                tool: item.tool,
              })
            )
          }
        >
          <Output text={plain(item.input) ?? ''} />
          {item.output !== undefined && item.output !== null && (
            <Output text={plain(item.output) ?? ''} />
          )}
        </Step>
      );
      if (item.server === 'viber_desktop_app' && item.tool === 'start_app' && !running)
        return (
          <>
            {step}
            <button
              type="button"
              className="chip open-preview"
              onClick={() => dispatchEvent(new CustomEvent('inspect-task', { detail: 'preview' }))}
            >
              <Play /> {t('runner.open')}
            </button>
          </>
        );
      if (!item.images?.length) return step;
      return (
        <>
          {step}
          <div className="tool-images">
            {item.images.map((id) => (
              <UploadedImage key={id} id={id} alt={named?.label ?? item.tool} zoom />
            ))}
          </div>
        </>
      );
    }
    case 'web_search':
      return <Step icon={Globe} label={t('timeline.webSearch', { query: item.query })} />;
    case 'plan':
      return (
        <div className="plan-card">
          <strong>
            <ListChecks /> {t('timeline.plan')}
          </strong>
          <PlanSteps steps={item.steps} />
        </div>
      );
    case 'subagent':
      return <WorkerCard threadId={item.childThreadId} title={item.description} />;
    case 'proof':
      return <ProofCard item={item} />;
    case 'approval': {
      const pending = pendingApprovals.find((a) => a.id === item.approvalId);
      if (pending) return <ApprovalCard approval={pending} />;
      const { answers, summary, feedback } = item.outcome ?? {};
      if (answers)
        return Object.entries(answers).map(([question, answer]) => (
          <Step
            key={question}
            icon={Check}
            label={
              <>
                {question} <strong>{answer}</strong>
              </>
            }
          />
        ));
      return (
        <Step
          icon={Ban}
          label={
            <>
              {t('timeline.denied')} <code>{summary}</code> {feedback}
            </>
          }
        />
      );
    }
    case 'artifact':
      return <Step icon={FileCode2} label={item.artifactId} />;
    case 'notice':
      return (
        <div className={`notice ${item.level}`}>
          {item.level === 'warn' ? <AlertTriangle /> : <Info />}
          <span>{item.text}</span>
        </div>
      );
    case 'error':
      return (
        <div className="notice bad">
          <AlertTriangle />
          <span>{errorText(item.message)}</span>
          <Retry item={item} />
        </div>
      );
  }
}
