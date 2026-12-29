import {
  type AgentQuestion,
  AgentQuestionSchema,
  type ApprovalRequest,
} from '@viber-desktop/contracts';
import { MessageCircleQuestion, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { patternText } from '../lib/permission';
import { approvalTool, toolLabel } from '../lib/tool-name';
import { useAppStore } from '../store/app-store';

function parseQuestions(input: unknown): AgentQuestion[] {
  const list = (input as { questions?: unknown } | undefined)?.questions;
  const parsed = AgentQuestionSchema.array().safeParse(list);
  return parsed.success ? parsed.data : [];
}
function Questions({ approval }: { approval: ApprovalRequest }) {
  const { t } = useTranslation();
  const respond = useAppStore((s) => s.respondApproval);
  const questions = parseQuestions(approval.input);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const answer = (q: AgentQuestion) =>
    [...(picked[q.question] ?? []), other[q.question]?.trim()].filter(Boolean).join(', ');
  function toggle(q: AgentQuestion, label: string) {
    const now = picked[q.question] ?? [];
    const next = now.includes(label)
      ? now.filter((x) => x !== label)
      : q.multiSelect
        ? [...now, label]
        : [label];
    setPicked({ ...picked, [q.question]: next });
  }
  return (
    <div className="ask question" data-testid="question-card">
      {approval.summary !== questions[0]?.question && <p>{approval.summary}</p>}
      {questions.map((q) => (
        <fieldset key={q.question}>
          <legend>
            <MessageCircleQuestion /> {q.question}
            {q.optional && <small> · {t('ask.optional')}</small>}
          </legend>
          <div className="choices">
            {q.options.map((o) => (
              <button
                key={o.label}
                type="button"
                aria-pressed={(picked[q.question] ?? []).includes(o.label)}
                onClick={() => toggle(q, o.label)}
              >
                <strong>{o.label}</strong>
                {o.description && <small>{o.description}</small>}
              </button>
            ))}
          </div>
          <input
            value={other[q.question] ?? ''}
            placeholder={t('ask.other')}
            aria-label={`${t('ask.other')} · ${q.question}`}
            onChange={(e) => setOther({ ...other, [q.question]: e.target.value })}
          />
        </fieldset>
      ))}
      <div className="ask-actions">
        <button
          type="button"
          className="yes"
          disabled={!questions.every((q) => q.optional || answer(q))}
          onClick={() =>
            void respond(approval.id, 'allow_once', {
              answers: Object.fromEntries(questions.map((q) => [q.question, answer(q)])),
            })
          }
        >
          {t('ask.send')}
        </button>
        <button type="button" onClick={() => void respond(approval.id, 'deny')}>
          {t('ask.skip')}
        </button>
      </div>
    </div>
  );
}
function Details({ approval }: { approval: ApprovalRequest }) {
  const { before, after, url } = (approval.input ?? {}) as Record<string, unknown>;
  if (approval.command)
    return (
      <>
        <pre>{approval.command}</pre>
        {approval.cwd && <small>{approval.cwd}</small>}
      </>
    );
  if (approval.kind === 'file_write')
    return (
      <>
        {approval.paths?.map((path) => (
          <code key={path}>{path}</code>
        ))}
        {typeof before === 'string' && before && <pre className="removed">{before}</pre>}
        {typeof after === 'string' && after && <pre className="added">{after}</pre>}
      </>
    );
  if (approval.kind === 'network' && typeof url === 'string' && url) return <pre>{url}</pre>;
  if (approval.input !== undefined && approval.input !== null)
    return <pre>{JSON.stringify(approval.input, null, 2).slice(0, 4000)}</pre>;
  return null;
}
export function ApprovalCard({ approval }: { approval: ApprovalRequest }) {
  const { t } = useTranslation();
  const respond = useAppStore((s) => s.respondApproval);
  const [feedback, setFeedback] = useState('');
  if (approval.kind === 'question') return <Questions approval={approval} />;
  const own = approvalTool(approval.tool);
  const named = own && toolLabel(t, own.server, own.name, approval.input);
  return (
    <div className="ask" data-testid="approval-card">
      <header>
        <ShieldAlert />
        <span>
          {t('ask.' + approval.kind)}
          <strong>
            {named ? [named.label, named.detail].filter(Boolean).join(': ') : approval.summary}
          </strong>
        </span>
      </header>
      <Details approval={approval} />
      {approval.sandboxed && (
        <p className="ask-reason" data-testid="ask-sandboxed">
          {t('ask.sandboxed')}
        </p>
      )}
      {approval.reason && <p className="ask-reason">{t('ask.reason.' + approval.reason)}</p>}
      {approval.rules?.length ? (
        <p className="ask-rules">
          {t('timeline.approveProject')}:{' '}
          {approval.rules.map((rule) => (
            <code key={rule}>{patternText(rule)}</code>
          ))}
        </p>
      ) : null}
      <div className="ask-actions">
        <button
          type="button"
          className="yes"
          onClick={() => void respond(approval.id, 'allow_once')}
        >
          {t('timeline.approveOnce')}
        </button>
        {approval.options.includes('allow_session') && (
          <button type="button" onClick={() => void respond(approval.id, 'allow_session')}>
            {t('timeline.approveSession')}
          </button>
        )}
        {approval.options.includes('allow_project') && (
          <button
            type="button"
            title={t('timeline.approveProjectHint')}
            onClick={() => void respond(approval.id, 'allow_project')}
          >
            {t('timeline.approveProject')}
          </button>
        )}
        <button
          type="button"
          className="no"
          onClick={() =>
            void respond(approval.id, 'deny', feedback.trim() ? { feedback: feedback.trim() } : {})
          }
        >
          {t('timeline.deny')}
        </button>
        <input
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          placeholder={t('timeline.feedbackPlaceholder')}
          aria-label={t('timeline.feedbackPlaceholder')}
        />
      </div>
    </div>
  );
}
