import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AccountStart } from './components/account-start';
import { AuthScreen } from './components/auth-screen';
import { Composer } from './components/composer';
import { Dialog, Welcome } from './components/desk';
import { Overview } from './components/overview';

const Pipelines = lazy(async () => ({
  default: (await import('./components/pipelines')).Pipelines,
}));

import { AutomationList } from './components/automations';
import { McpServers } from './components/mcp-servers';
import { Permissions } from './components/permissions';
import { ProjectMemory } from './components/project-memory';
import { ProjectModal } from './components/project-modal';
import { ProjectSetup, SetupBanner } from './components/project-setup';
import { ProofBar } from './components/proof-card';
import { PullStrip } from './components/pull-strip';
import { RightPanel } from './components/right-panel';
import { useModelLabel } from './components/run-options';
import { Sidebar } from './components/sidebar';
import { StatusDot } from './components/status-dot';
import { TeamStrip } from './components/team-view';

const Timeline = lazy(async () => ({ default: (await import('./components/timeline')).Timeline }));

import { TopBar } from './components/top-bar';
import { WorkingLine } from './components/working-line';
import { desktop } from './lib/desktop';
import { type RightTab, useAppStore } from './store/app-store';

const Arena = lazy(async () => ({ default: (await import('./components/arena')).Arena }));
export function App() {
  const { t } = useTranslation();
  const modelLabel = useModelLabel();
  const projectId = useAppStore((s) => s.selectedProjectId);
  const view = useAppStore((s) => s.mainView);
  const connected = useAppStore((s) => s.connected);
  const threads = useAppStore((s) => s.threads);
  const selectedThreadId = useAppStore((s) => s.selectedThreadId);
  const itemsByThread = useAppStore((s) => s.itemsByThread);
  const pendingApprovalsByThread = useAppStore((s) => s.pendingApprovalsByThread);
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [choosing, setChoosing] = useState(Boolean(desktop));

  const [modal, setModal] = useState<'search' | 'settings' | null>(null);
  const [left, setLeft] = useState(() => innerWidth >= 800);
  const [right, setRight] = useState(false);
  const [light, setLight] = useState(() => localStorage.getItem('viber-desktop.theme') === 'light');
  useEffect(() => {
    document.documentElement.classList.toggle('light', light);
    document.documentElement.classList.toggle('dark', !light);
    localStorage.setItem('viber-desktop.theme', light ? 'light' : 'dark');
    void desktop?.theme(!light);
  }, [light]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape' && innerWidth < 1000) {
        if (innerWidth < 800) setLeft(false);
        setRight(false);
      }
      if (choosing || !connected || (!e.ctrlKey && !e.metaKey) || addProjectOpen) return;
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setModal('search');
      }
      if (e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setModal(null);
        if (projectId) void useAppStore.getState().selectThread(null);
        else setAddProjectOpen(true);
      }
    }
    const small = matchMedia('(max-width:799px)'),
      slim = matchMedia('(max-width:999px)');
    function resize() {
      setLeft(!small.matches);
      if (slim.matches) setRight(false);
    }
    small.addEventListener('change', resize);
    slim.addEventListener('change', resize);
    const inspect = (e: Event) => {
      const tab = (e as CustomEvent<RightTab | null>).detail;
      if (tab) useAppStore.getState().setRightTab(tab);
      setRight(true);
    };
    window.addEventListener('inspect-task', inspect);
    window.addEventListener('keydown', key);
    return () => {
      small.removeEventListener('change', resize);
      slim.removeEventListener('change', resize);
      window.removeEventListener('inspect-task', inspect);
      window.removeEventListener('keydown', key);
    };
  }, [connected, projectId, addProjectOpen, choosing]);
  if (!connected) {
    return <AuthScreen />;
  }
  if (choosing) return <AccountStart done={() => setChoosing(false)} />;
  async function openProject() {
    const folder = desktop ? await desktop.pickFolder().catch(() => undefined) : undefined;
    if (folder === null) return;
    try {
      if (!folder) throw new Error('No folder picker');
      await useAppStore.getState().addProject(folder);
    } catch {
      setAddProjectOpen(true);
    }
  }

  const activeThread = threads.find((tr) => tr.id === selectedThreadId) ?? null;
  const activeItems = activeThread ? (itemsByThread[activeThread.id] ?? []) : [];
  const activeApprovals = activeThread ? (pendingApprovalsByThread[activeThread.id] ?? []) : [];

  return (
    <div className="shell">
      {left && (
        <>
          <button
            className="shade mobile"
            type="button"
            aria-label={t('desk.close')}
            onClick={() => setLeft(false)}
          />
          <Sidebar
            close={() => {
              if (innerWidth < 800) setLeft(false);
            }}
            settings={() => setModal('settings')}
            onOpenAddProject={() => void openProject()}
          />
        </>
      )}
      <div className="stage">
        <TopBar
          open={() => setModal('search')}
          theme={() => setLight(!light)}
          light={light}
          toggleLeft={() => setLeft(!left)}
          toggleRight={() => setRight(!right)}
        />
        <div className="work">
          {view === 'arena' ? (
            <Suspense
              fallback={
                <div role="status" className="p-6">
                  …
                </div>
              }
            >
              <Arena key={projectId} projectId={projectId} />
            </Suspense>
          ) : view === 'memory' ? (
            <ProjectMemory key={projectId} projectId={projectId} />
          ) : view === 'automations' ? (
            <AutomationList key={projectId} projectId={projectId} />
          ) : view === 'mcp' ? (
            <McpServers key={projectId} projectId={projectId} />
          ) : view === 'permissions' ? (
            <Permissions key={projectId} projectId={projectId} />
          ) : view === 'setup' ? (
            <ProjectSetup key={projectId} projectId={projectId} />
          ) : view === 'board' || view === 'stats' ? (
            <Overview stats={view === 'stats'} />
          ) : view === 'pipelines' ? (
            <Suspense fallback={<div role="status">…</div>}>
              <Pipelines key={projectId} />
            </Suspense>
          ) : (
            <>
              {activeThread ? (
                <main className="chat">
                  <div className="chat-heading">
                    <h1 className="truncate">{activeThread.title}</h1>
                    <span>{modelLabel(activeThread)}</span>
                    {activeThread.usage.contextPercent !== undefined && (
                      <span title={t('timeline.contextHint')}>
                        {t('timeline.context', {
                          n: Math.round(activeThread.usage.contextPercent),
                        })}
                      </span>
                    )}
                    <span data-testid="active-thread-status">
                      <StatusDot status={activeThread.status} />
                      {t('status.' + activeThread.status)}
                    </span>
                  </div>
                  <Suspense fallback={<div className="flex-1" />}>
                    <Timeline
                      key={activeThread.id}
                      items={activeItems}
                      pendingApprovals={activeApprovals}
                    />
                  </Suspense>
                  <SetupBanner key={'setup-' + activeThread.id} thread={activeThread} />
                  <WorkingLine thread={activeThread} items={activeItems} />
                  <TeamStrip lead={activeThread} />
                  <ProofBar
                    key={'proof-' + activeThread.id}
                    thread={activeThread}
                    items={activeItems}
                  />
                  <PullStrip key={'pull-' + activeThread.id} thread={activeThread} />
                  {activeThread.status !== 'archived' && activeThread.role !== 'reviewer' && (
                    <Composer key={'input-' + activeThread.id} activeThread={activeThread} />
                  )}
                </main>
              ) : (
                <Welcome add={() => void openProject()}>
                  <Composer key={projectId} activeThread={null} />
                </Welcome>
              )}
              {activeThread && right && (
                <>
                  <button
                    type="button"
                    className="shade narrow"
                    aria-label={t('desk.close')}
                    onClick={() => setRight(false)}
                  />
                  <RightPanel
                    key={activeThread.id}
                    activeThread={activeThread}
                    items={activeItems}
                    close={() => setRight(false)}
                  />
                </>
              )}
            </>
          )}
        </div>
      </div>
      {modal && (
        <Dialog
          key={modal}
          kind={modal}
          close={() => setModal(null)}
          add={() => void openProject()}
          settings={() => setModal('settings')}
        />
      )}
      <ProjectModal open={addProjectOpen} onClose={() => setAddProjectOpen(false)} />
    </div>
  );
}
