import type { Thread } from '@viber-desktop/contracts';
import { CircleCheck, CircleX, GitPullRequest, LoaderCircle, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorText, messageOf } from '../lib/error-text';
import { rpcClient } from '../store/app-store';

const icons = {
  none: GitPullRequest,
  pending: LoaderCircle,
  passed: CircleCheck,
  failed: CircleX,
};
// What GitHub says about the pull request of this task, and the switch for automatic fixes.
export function PullStrip({ thread }: { thread: Thread }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { pull } = thread;
  if (!pull) return null;
  const open = pull.state === 'open';
  const Icon = open ? icons[pull.checks] : GitPullRequest;
  async function act(method: string, params: object) {
    setBusy(true);
    setError('');
    try {
      await rpcClient.call(method, { threadId: thread.id, ...params });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const problem = error || (pull.problem && errorText(pull.problem));
  return (
    <section
      className="pull-strip"
      data-testid="pull-strip"
      data-state={open ? pull.checks : pull.state}
      aria-label={`PR #${pull.number}`}
    >
      <Icon />
      <a href={pull.url} target="_blank" rel="noreferrer">
        PR #{pull.number}
      </a>
      <span>
        {t(open ? `pull.${pull.checks}` : `pull.${pull.state}`)}
        {pull.failing.length > 0 && `: ${pull.failing.slice(0, 3).join(', ')}`}
        {pull.failing.length > 3 && ` +${pull.failing.length - 3}`}
        {open && pull.conflict && ` · ${t('pull.conflict')}`}
        {pull.fixing && ` · ${t('pull.fixing')}`}
      </span>
      {open && (
        <>
          {thread.workspace.mode === 'worktree' && thread.policy !== 'read_only' && (
            <label title={t('pull.autoHint', { branch: pull.branch })}>
              <input
                type="checkbox"
                data-testid="pull-auto"
                checked={pull.autoFix}
                disabled={busy}
                onChange={(e) => void act('pull.configure', { autoFix: e.target.checked })}
              />
              {t('pull.auto')}
            </label>
          )}
          <button
            type="button"
            aria-label={t('pull.refresh')}
            title={t('pull.refresh')}
            disabled={busy}
            onClick={() => void act('pull.refresh', {})}
          >
            <RefreshCw className={busy ? 'animate-spin' : ''} />
          </button>
        </>
      )}
      {problem && <p role="status">{problem}</p>}
    </section>
  );
}
