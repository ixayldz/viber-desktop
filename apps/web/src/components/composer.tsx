import type { GitInfo, TeamMember, Thread, UploadId } from '@viber-desktop/contracts';
import { ArrowUp, FileText, Paperclip, SlidersHorizontal, Square, Users, X } from 'lucide-react';
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { chooseWithKeys } from '../lib/choices';
import { keepDraft, readDraft } from '../lib/drafts';
import { messageOf } from '../lib/error-text';
import { allowNotifications } from '../lib/notify';
import { confirmTrust } from '../lib/trust';
import { imageTypes, upload } from '../lib/uploads';
import { rpcClient, useAppStore } from '../store/app-store';
import { CommandMenu } from './command-menu';
import { Files } from './files';
import { LimitNote } from './limits';
import {
  defaultNetwork,
  EffortSelect,
  loadOptions,
  ModelSelect,
  PolicySelect,
  type RunOptions,
  saveOptions,
  TeamEditor,
} from './run-options';
import { UploadedImage } from './uploaded-image';

// Undefined until the answer arrives. A folder without commits cannot have worktrees.
function useGit(projectId: string | null) {
  const [info, setInfo] = useState<GitInfo>();
  const load = useCallback(async () => {
    const next = projectId ? await rpcClient.call<GitInfo>('git.info', { projectId }) : undefined;
    setInfo(next);
    return next;
  }, [projectId]);
  useEffect(() => {
    const refresh = () => void load().catch(() => setInfo(undefined));
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);
  return [info, load] as const;
}

export function Composer({ activeThread }: { activeThread: Thread | null }) {
  const { t } = useTranslation();
  const selectedProjectId = useAppStore((s) => s.selectedProjectId);
  const providers = useAppStore((s) => s.providers);
  const queuedByThread = useAppStore((s) => s.queuedByThread);
  const startThread = useAppStore((s) => s.startThread);
  const sendTurn = useAppStore((s) => s.sendTurn);
  const steerOrQueue = useAppStore((s) => s.steerOrQueue);
  const interruptTurn = useAppStore((s) => s.interruptTurn);
  const [git, reloadGit] = useGit(activeThread ? null : selectedProjectId);

  const [pending, setPending] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [base, setBase] = useState('');
  const [error, setError] = useState('');
  const draftKey = activeThread?.id ?? `new:${selectedProjectId}`;
  const [text, setText] = useState(() => readDraft(draftKey).text);
  const [attached, setAttached] = useState(() => readDraft(draftKey).attached);
  const [planOnly, setPlanOnly] = useState(false);
  const [chosen, setChosen] = useState<RunOptions>();
  const [teamDraft, setTeamDraft] = useState<TeamMember[]>();
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => keepDraft(draftKey, { text, attached }), [draftKey, text, attached]);

  const isRunning =
    activeThread?.status === 'running' || activeThread?.status === 'awaiting_approval';
  const saved = chosen ?? loadOptions();
  const isolated = git ? git.repository && git.hasCommits : true;
  const run: RunOptions = activeThread
    ? {
        ...activeThread,
        worktree: activeThread.workspace.mode === 'worktree',
        team: activeThread.team ?? [],
      }
    : { ...saved, worktree: saved.worktree && isolated, team: isolated ? saved.team : [] };
  const team = teamDraft ?? run.team;
  const teamOpen = teamDraft !== undefined || (!activeThread && run.team.length > 0);
  // Pipelines, reviewers and workers got their settings from whoever started them.
  const fixed = Boolean(activeThread?.runId || activeThread?.role);
  const ready = Boolean(activeThread) || providers.length > 0;
  const mention = /(?:^|\s)@([^\s@]{0,256})$/.exec(text)?.[1];
  const queued = activeThread ? (queuedByThread[activeThread.id] ?? []) : [];

  const settings = (projectId: string, worktree: boolean) => ({
    projectId,
    workspaceMode: worktree ? ('worktree' as const) : ('local' as const),
    provider: run.provider,
    ...(run.model ? { model: run.model } : {}),
    reasoningEffort: run.reasoningEffort,
    policy: run.policy,
    network: run.network,
    ...(run.team.length && worktree ? { team: run.team } : {}),
  });
  // The model of a resting task starts while the person still writes, and so does all that a new
  // task needs.
  const warmed = useRef({ key: '', at: 0 });
  function warm() {
    if (isRunning) return;
    const next =
      !activeThread && selectedProjectId && git && !base.trim() && run.provider !== 'mock'
        ? settings(selectedProjectId, run.worktree && git.repository && git.hasCommits)
        : undefined;
    if (!activeThread && !next) return;
    const key = `${activeThread?.id ?? JSON.stringify(next)} ${planOnly}`;
    if (warmed.current.key === key && Date.now() - warmed.current.at < 60_000) return;
    warmed.current = { key, at: Date.now() };
    // Without it the start only takes longer.
    const started = activeThread
      ? rpcClient.call('thread.warm', { threadId: activeThread.id, planOnly })
      : rpcClient.call('thread.prepare', { ...next, planOnly });
    void started.catch(() => {});
  }
  function change(next: Partial<RunOptions>) {
    setError('');
    if (!activeThread) {
      const options = { ...run, ...next };
      setChosen(options);
      saveOptions(options);
      return;
    }
    const { worktree: _worktree, ...fields } = next;
    // An emptied choice has to be sent as null. Leaving it out would keep the old value.
    const body = Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        value === undefined || (Array.isArray(value) && !value.length) ? null : value,
      ]),
    );
    void rpcClient
      .call('thread.configure', { threadId: activeThread.id, ...body })
      .catch((e) => setError(messageOf(e)));
  }
  function toggleTeam() {
    if (activeThread) return setTeamDraft(teamDraft ? undefined : (activeThread.team ?? []));
    if (teamOpen) {
      setTeamDraft(undefined);
      change({ team: [] });
    } else
      change({
        team: [{ provider: run.provider, ...(run.model ? { model: run.model } : {}) }],
        worktree: true,
      });
  }
  async function attach(files: Iterable<File>) {
    setError('');
    for (const file of files) {
      try {
        const id = await upload(file);
        const image = imageTypes.includes(file.type);
        setAttached((list) => [...list, { id, name: file.name || 'file', image }]);
      } catch (e) {
        setError(messageOf(e));
      }
    }
  }
  function replaceText(value: string) {
    setText(value);
    input.current?.focus();
  }
  function command(c: string) {
    const s = useAppStore.getState();
    if (c === '/plan') setPlanOnly(true);
    else if (c === '/mode' && !fixed)
      document.querySelector<HTMLSelectElement>('[data-policy] select')?.focus();
    else if (c === '/model' && !fixed)
      document.querySelector<HTMLSelectElement>('[data-model]')?.focus();
    else if (c === '/team' && !fixed && run.worktree) toggleTeam();
    else if ((c === '/review' || c === '/handoff') && activeThread) {
      s.setRightTab(c === '/review' ? 'diff' : 'info');
      window.dispatchEvent(new Event('inspect-task'));
    } else if (c === '/arena' || c === '/pipeline' || c === '/memory' || c === '/mcp')
      s.setMainView(c === '/pipeline' ? 'pipelines' : (c.slice(1) as 'arena' | 'memory' | 'mcp'));
    else return false;
    setText('');
    return true;
  }
  const submit = async () => {
    if (pending || !ready) return;
    setPending(true);
    setError('');
    allowNotifications();
    try {
      const trimmed = text.trim();
      if (!trimmed || command(trimmed)) return;
      const images = attached.filter((a) => a.image).map(({ id }) => ({ uploadId: id }));
      const files = attached
        .filter((a) => !a.image)
        .map(({ id, name }) => ({ uploadId: id, name }));
      const message = {
        text: trimmed,
        planOnly,
        ...(images.length ? { images } : {}),
        ...(files.length ? { files } : {}),
      };
      if (activeThread) {
        if (
          !isRunning &&
          (activeThread.provider !== 'mock' || activeThread.workspace.setupPending) &&
          !(await confirmTrust(
            activeThread.projectId,
            t('composer.trust'),
            activeThread.provider === 'mock',
          ))
        )
          return;
        await (isRunning ? steerOrQueue : sendTurn)(activeThread.id, message);
      } else {
        if (!selectedProjectId) return;
        const { provider } = run;
        // A quick person sends before the state of the folder has arrived.
        const { repository, hasCommits } = git ?? (await reloadGit()) ?? {};
        const worktree = run.worktree && Boolean(repository && hasCommits);
        if (
          (provider !== 'mock' || worktree) &&
          !(await confirmTrust(selectedProjectId, t('composer.trust'), provider === 'mock'))
        )
          return;
        await startThread({
          ...settings(selectedProjectId, worktree),
          baseRef: worktree && base.trim() ? base.trim() : undefined,
          input: message,
        });
      }
      setText('');
      setAttached([]);
      setPlanOnly(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setPending(false);
      input.current?.focus();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (!e.shiftKey && !e.ctrlKey && !e.altKey && chooseWithKeys(menu.current, e.key, text)) {
      e.preventDefault();
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    } else if (e.key === 'Escape' && activeThread && isRunning) {
      e.preventDefault();
      void interruptTurn(activeThread.id);
    }
  };

  if (!activeThread && !selectedProjectId)
    return <p className="muted p-4 text-center text-xs">{t('composer.selectProjectFirst')}</p>;

  return (
    <div className="composer">
      {error && (
        <div role="alert" className="mb-2 text-xs">
          {error}
        </div>
      )}
      {queued.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="muted">{t('composer.queuedCount', { count: queued.length })}</span>
          {queued.map((q, i) => (
            <span key={`${q.text}-${q.planOnly ? 'p' : 'n'}`} className="chip">
              {q.text}
              <button
                type="button"
                aria-label={t('desk.remove')}
                onClick={() =>
                  void rpcClient
                    .call('queue.update', {
                      threadId: activeThread?.id,
                      queued: queued.filter((_, n) => n !== i),
                    })
                    .catch((e) => setError(messageOf(e)))
                }
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {/* biome-ignore lint/a11y/noStaticElementInteractions: dropping is a shortcut for the image button. */}
      <div
        className="compose-box"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          void attach(e.dataTransfer.files);
        }}
      >
        <div ref={menu}>
          {text.startsWith('/') && !text.includes(' ') && (
            <CommandMenu
              text={text}
              task={Boolean(activeThread)}
              projectId={selectedProjectId}
              provider={run.provider}
              run={command}
              insert={replaceText}
            />
          )}
          {mention !== undefined && selectedProjectId && (
            <Files
              projectId={selectedProjectId}
              threadId={activeThread?.id}
              query={mention}
              insert={(file) =>
                replaceText(
                  `${text.slice(0, text.length - mention.length - 1)}${JSON.stringify(file)} `,
                )
              }
            />
          )}
        </div>
        {attached.length > 0 && (
          <div className="attachments">
            {attached.map(({ id, name, image }) => (
              <span key={id}>
                {image ? (
                  <UploadedImage id={id} />
                ) : (
                  <b>
                    <FileText /> {name}
                  </b>
                )}
                <button
                  type="button"
                  aria-label={image ? t('composer.removeImage') : `${t('flow.remove')} ${name}`}
                  onClick={() => setAttached(attached.filter((x) => x.id !== id))}
                >
                  <X />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={input}
          rows={activeThread ? 2 : 3}
          disabled={pending}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value) warm();
          }}
          onKeyDown={handleKeyDown}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            void attach(e.clipboardData.files);
          }}
          placeholder={isRunning ? t('composer.runningPlaceholder') : t('composer.placeholder')}
          data-testid="composer-input"
        />
        {teamOpen && !fixed && (
          <>
            <TeamEditor
              lead={run}
              team={team}
              onChange={(next) => (activeThread ? setTeamDraft(next) : change({ team: next }))}
            />
            {activeThread && (
              <button
                type="button"
                className="chip"
                onClick={() => {
                  change({ team });
                  setTeamDraft(undefined);
                }}
              >
                {t('team.save')}
              </button>
            )}
          </>
        )}

        <div className="compose-bar">
          <div>
            <button
              type="button"
              aria-label={t('composer.image')}
              title={t('composer.image')}
              onClick={() => picker.current?.click()}
            >
              <Paperclip />
            </button>
            <input
              ref={picker}
              type="file"
              hidden
              multiple
              data-testid="image-input"
              onChange={(e) => {
                void attach(Array.from(e.target.files ?? []));
                e.target.value = '';
              }}
            />
            {!fixed && ready && (
              <>
                <ModelSelect
                  label={t(run.team.length ? 'team.lead' : 'composer.model')}
                  value={run}
                  {...(activeThread ? { demo: activeThread.provider === 'mock' } : {})}
                  {...(isRunning ? { only: run.provider } : {})}
                  onChange={({ provider, model }) => {
                    const moved = provider !== run.provider;
                    change({
                      provider,
                      model,
                      reasoningEffort: undefined,
                      ...(moved
                        ? {
                            network: defaultNetwork(provider),
                            worktree: provider !== 'mock',
                            ...(run.policy === 'read_only' ? { policy: 'supervised' } : {}),
                            // Demo workers and real ones cannot share a team.
                            ...((provider === 'mock') !== (run.provider === 'mock')
                              ? { team: [] }
                              : {}),
                          }
                        : {}),
                    });
                  }}
                />
                <EffortSelect
                  provider={run.provider}
                  model={run.model}
                  value={run.reasoningEffort}
                  onChange={(reasoningEffort) => change({ reasoningEffort })}
                />
                <span data-policy>
                  <PolicySelect
                    provider={run.provider}
                    value={run.policy}
                    onChange={(policy) => change({ policy })}
                  />
                </span>
              </>
            )}
            <label className="chip" title={t('slash.plan')}>
              <input
                type="checkbox"
                checked={planOnly}
                onChange={(e) => setPlanOnly(e.target.checked)}
              />
              {t('composer.plan')}
            </label>
            {!fixed && ready && (
              <>
                <button
                  type="button"
                  className="chip"
                  data-testid="team-toggle"
                  aria-pressed={teamOpen || run.team.length > 0}
                  disabled={activeThread ? !run.worktree : !isolated}
                  title={t(run.worktree || !activeThread ? 'slash.team' : 'team.needsWorktree')}
                  onClick={toggleTeam}
                >
                  <Users /> {t('team.title')}
                  {run.team.length > 0 && ` · ${run.team.length}`}
                </button>
                <button
                  type="button"
                  aria-label={t('desk.advanced')}
                  title={t('desk.advanced')}
                  aria-expanded={advanced}
                  onClick={() => setAdvanced(!advanced)}
                >
                  <SlidersHorizontal />
                </button>
              </>
            )}
          </div>
          <div>
            {isRunning && activeThread && (
              <button
                type="button"
                className="stop"
                onClick={() => void interruptTurn(activeThread.id)}
                data-testid="stop-turn-button"
                title="Esc"
              >
                <Square />
                {t('composer.stop')}
              </button>
            )}
            <button
              type="button"
              onClick={() => void submit()}
              disabled={pending || !ready || !text.trim()}
              aria-label={isRunning ? t('composer.steer') : t('composer.send')}
              data-testid="send-turn-button"
            >
              <ArrowUp />
            </button>
          </div>
        </div>
        {advanced && !fixed && (
          <div className="advanced">
            {!activeThread && (
              <label>
                {t('composer.place')}
                <select
                  value={run.worktree ? 'worktree' : 'local'}
                  disabled={!isolated || run.team.length > 0}
                  onChange={(e) => change({ worktree: e.target.value === 'worktree' })}
                >
                  <option value="worktree">{t('composer.placeWorktree')}</option>
                  <option value="local">{t('composer.placeLocal')}</option>
                </select>
              </label>
            )}
            <label>
              {t('composer.network')}
              <select
                value={run.network}
                onChange={(e) => change({ network: e.target.value as RunOptions['network'] })}
              >
                <option value="on">{t('composer.networkOn')}</option>
                <option value="off">{t('composer.networkOff')}</option>
              </select>
            </label>
            {!activeThread && run.worktree && (
              <label>
                {t('desk.base')}
                <input value={base} placeholder="HEAD" onChange={(e) => setBase(e.target.value)} />
              </label>
            )}
            {run.provider === 'acp' && <p>{t('composer.acpWarning')}</p>}
          </div>
        )}
      </div>
      <LimitNote provider={run.provider} />
      {!activeThread && (
        <div className="compose-note">
          <span>
            {!ready
              ? t('composer.loading')
              : run.provider === 'mock'
                ? t('desk.demo')
                : t(run.worktree ? 'composer.noteWorktree' : 'composer.noteLocal')}
            {ready && run.worktree && !base.trim() && git?.changes
              ? ` ${t('composer.noteChanges', { count: git.changes })}`
              : ''}
          </span>
          {!isolated && (
            <button
              type="button"
              onClick={() => {
                if (!confirm(t('composer.gitConfirm'))) return;
                void rpcClient
                  .call('git.init', { projectId: selectedProjectId })
                  .then(reloadGit)
                  .catch((e) => setError(messageOf(e)));
              }}
            >
              {t('composer.gitInit')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
