import type {
  GitInfo,
  MergeResult,
  PullRequestResult,
  PushResult,
  Thread,
  WorkspaceDiff,
} from '@viber-desktop/contracts';
import { FolderInput, GitCommitHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { slug } from '../lib/patch';
import { rpcClient } from '../store/app-store';

type Step = 'commit' | 'push' | 'pr';
// From reviewed files to the project folder, a branch, the remote or a pull request.
export function PublishBar({ thread, review }: { thread: Thread; review: WorkspaceDiff }) {
  const { t } = useTranslation();
  const threadId = thread.id;
  const [git, setGit] = useState<GitInfo>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [link, setLink] = useState('');
  const [message, setMessage] = useState(thread.title);
  const local = thread.workspace.mode === 'local';
  const [branch, setBranch] = useState('');
  useEffect(() => {
    void rpcClient
      .call<GitInfo>('git.info', { projectId: thread.projectId })
      .then((info) => {
        setGit(info);
        const own = local && info.branch && !/^(main|master)$/.test(info.branch);
        setBranch(
          (b) => b || (own ? info.branch : `viber-desktop/${slug(thread.title) || 'is'}`) || '',
        );
      })
      .catch(() => {});
  }, [thread.projectId, thread.title, local]);

  async function work(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setDone('');
    setLink('');
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const apply = () =>
    work(async () => {
      const { conflicts, files } = await rpcClient.call<MergeResult>('git.apply', { threadId });
      if (conflicts.length) setError(`${t('publish.conflict')} ${conflicts.join(', ')}`);
      else setDone(files.length ? t('publish.applied', { n: files.length }) : t('publish.same'));
    });
  const publish = (step: Step) =>
    work(async () => {
      if (step !== 'commit' && !confirm(t('publish.pushConfirm', { branch, remote: git?.remote })))
        return;
      const { tree, head } = review;
      await rpcClient
        .call('git.commit', { threadId, message, branch, tree, head })
        // Pushing again without new changes is fine.
        .catch((e) => {
          if (step === 'commit' || !String(e).includes('No changes')) throw e;
        });
      setDone(t('publish.committed', { branch }));
      if (step === 'commit') return;
      const [title = '', ...rest] = message.trim().split('\n');
      if (step === 'push') {
        const pushed = await rpcClient.call<PushResult>('git.push', { threadId, branch });
        setDone(t('publish.pushed', { branch }));
        setLink(pushed.newPr ?? '');
        return;
      }
      const body = rest.join('\n').trim();
      const pr = await rpcClient.call<PullRequestResult>('git.createPr', {
        threadId,
        branch,
        title: title.slice(0, 250),
        body,
      });
      setDone(t(pr.created ? 'publish.prReady' : 'publish.prForm'));
      setLink(pr.url);
    });

  return (
    <div className="publish">
      <div>
        {!local && (
          <button
            type="button"
            className="primary"
            data-testid="apply-changes"
            disabled={busy}
            title={t('publish.applyHint')}
            onClick={() => void apply()}
          >
            <FolderInput /> {t('publish.apply')}
          </button>
        )}
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <GitCommitHorizontal /> {t(git?.remote ? 'publish.openRemote' : 'publish.open')}
        </button>
      </div>
      {open && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void publish('commit');
          }}
        >
          <label>
            {t('publish.message')}
            <textarea
              rows={2}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          <label>
            {t('publish.branch')}
            <input
              required
              pattern="[A-Za-z0-9][A-Za-z0-9._\/\-]*"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
            />
          </label>
          {thread.workspace.includesLocal && <p className="muted">{t('publish.includesLocal')}</p>}
          <div>
            <button type="submit" data-testid="commit" disabled={busy}>
              {t('publish.commit')}
            </button>
            {git?.remote && (
              <>
                <button type="button" disabled={busy} onClick={() => void publish('push')}>
                  {t('publish.push')}
                </button>
                <button type="button" disabled={busy} onClick={() => void publish('pr')}>
                  {t('publish.pr')}
                </button>
              </>
            )}
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {done && (
        <p className="ready" role="status">
          {done}{' '}
          {link && (
            <a href={link} target="_blank" rel="noreferrer">
              {t('publish.link')}
            </a>
          )}
        </p>
      )}
    </div>
  );
}
