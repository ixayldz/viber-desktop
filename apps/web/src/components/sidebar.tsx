import type { Thread } from '@viber-desktop/contracts';
import type { TFunction } from 'i18next';
import {
  BookOpen,
  CalendarClock,
  ChartNoAxesColumn,
  ChevronRight,
  Columns3,
  FolderPlus,
  Layers3,
  Plug,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Workflow,
  Wrench,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type MainView, type SidebarFilter, useAppStore } from '../store/app-store';
import { useModelLabel } from './run-options';
import { StatusDot } from './status-dot';

export const views = [
  ['arena', 'arena.title', Layers3],
  ['pipelines', 'nav.pipelines', Workflow],
  ['board', 'nav.board', Columns3],
  ['memory', 'memory.title', BookOpen],
  ['automations', 'automation.title', CalendarClock],
  ['mcp', 'mcp.title', Plug],
  ['permissions', 'permission.title', ShieldCheck],
  ['setup', 'setup.title', Wrench],
  ['stats', 'nav.stats', ChartNoAxesColumn],
] as const;
const filters: SidebarFilter[] = ['active', 'waiting', 'archived'];
const waiting = ['awaiting_approval', 'awaiting_review'];

function ago(ts: number, t: TFunction) {
  const minutes = Math.floor((Date.now() - ts) / 60000);
  if (minutes < 1) return t('ago.now');
  if (minutes < 60) return t('ago.minutes', { n: minutes });
  if (minutes < 1440) return t('ago.hours', { n: Math.floor(minutes / 60) });
  return t('ago.days', { n: Math.floor(minutes / 1440) });
}

export function Sidebar({
  onOpenAddProject,
  settings,
  close,
}: {
  onOpenAddProject: () => void;
  settings: () => void;
  close: () => void;
}) {
  const { t } = useTranslation();
  const label = useModelLabel();
  const [search, setSearch] = useState('');
  const [all, setAll] = useState<string[]>([]);
  const [tools, setTools] = useState(() => localStorage.getItem('viber-desktop.tools') === 'open');
  const view = useAppStore((s) => s.mainView);
  const projects = useAppStore((s) => s.projects);
  const threads = useAppStore((s) => s.threads);
  const selectedProjectId = useAppStore((s) => s.selectedProjectId);
  const selectedThreadId = useAppStore((s) => s.selectedThreadId);
  const filter = useAppStore((s) => s.sidebarFilter);
  const setSidebarFilter = useAppStore((s) => s.setSidebarFilter);
  const selectProject = useAppStore((s) => s.selectProject);
  const selectThread = useAppStore((s) => s.selectThread);
  function navigate(v: MainView) {
    useAppStore.getState().setMainView(v);
    close();
  }

  const query = search.trim().toLocaleLowerCase();
  const matches = (thread: Thread) =>
    (!query || `${thread.title} ${label(thread)}`.toLocaleLowerCase().includes(query)) &&
    (filter === 'archived'
      ? thread.status === 'archived'
      : filter === 'waiting'
        ? waiting.includes(thread.status)
        : thread.status !== 'archived');
  const selected = threads.find((x) => x.id === selectedThreadId);
  // Workers belong to their lead. They stay folded until that task is open or they need an answer.
  const isWorker = (x: Thread) => x.role === 'worker' && threads.some((p) => p.id === x.parentId);
  const row = (thread: Thread, child = false) => (
    <button
      key={thread.id}
      type="button"
      onClick={() => {
        void selectThread(thread.id);
        close();
      }}
      data-testid={`thread-item-${thread.id}`}
      className={child ? 'task child' : 'task'}
      aria-current={selectedThreadId === thread.id && view === 'threads' ? 'page' : undefined}
      title={`${thread.title} · ${label(thread)}`}
    >
      <StatusDot status={thread.status} />
      <span>{thread.title}</span>
      <small>{ago(thread.updatedAt, t)}</small>
    </button>
  );

  return (
    <aside className="rail">
      <div className="brand">
        <img src="/viber-desktop.svg" alt="" />
        Viber Desktop
        <button className="mobile ml-auto" type="button" onClick={close}>
          ✕
        </button>
      </div>
      <button
        type="button"
        data-testid="new-thread-button"
        className="compose-new"
        onClick={() => {
          if (!projects.length) onOpenAddProject();
          else void selectThread(null);
          close();
        }}
      >
        <Plus />
        {t('sidebar.newThread')}
        <kbd>Ctrl J</kbd>
      </button>
      {projects.length > 0 && (
        <label className="rail-search">
          <Search />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('desk.search')}
          />
          <select
            aria-label={t('sidebar.filter')}
            value={filter}
            onChange={(e) => setSidebarFilter(e.target.value as SidebarFilter)}
          >
            {filters.map((f) => (
              <option key={f} value={f}>
                {t('sidebar.filters.' + f)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="project-label">
        {t('sidebar.projects')}
        <button
          type="button"
          onClick={() => {
            close();
            onOpenAddProject();
          }}
          data-testid="add-project-button"
          title={t('sidebar.addProject')}
          aria-label={t('sidebar.addProject')}
        >
          <FolderPlus />
        </button>
      </div>
      <div className="projects">
        {!projects.length && <p>{t('sidebar.noProjects')}</p>}
        {projects.map((project) => {
          const own = threads
            .filter((x) => x.projectId === project.id && matches(x))
            .sort((a, b) => b.updatedAt - a.updatedAt);
          const top = own.filter((x) => !isWorker(x));
          const shown = all.includes(project.id) || query ? top : top.slice(0, 8);
          return (
            <section key={project.id}>
              <button
                type="button"
                className="project"
                aria-current={selectedProjectId === project.id ? 'true' : undefined}
                onClick={() => {
                  selectProject(project.id);
                  navigate('threads');
                }}
                title={project.rootPath}
              >
                {project.name}
              </button>
              {shown.map((thread) => {
                const workers = own.filter(
                  (x) =>
                    isWorker(x) &&
                    x.parentId === thread.id &&
                    (thread.id === selected?.id ||
                      thread.id === selected?.parentId ||
                      waiting.includes(x.status)),
                );
                return [row(thread), ...workers.map((w) => row(w, true))];
              })}
              {top.length > shown.length && (
                <button type="button" className="more" onClick={() => setAll([...all, project.id])}>
                  {t('sidebar.more', { n: top.length - shown.length })}
                </button>
              )}
            </section>
          );
        })}
      </div>
      <nav aria-label={t('sidebar.tools')}>
        <button
          type="button"
          aria-expanded={tools}
          onClick={() => {
            localStorage.setItem('viber-desktop.tools', tools ? '' : 'open');
            setTools(!tools);
          }}
        >
          <ChevronRight className={tools ? 'turned' : ''} />
          {t('sidebar.tools')}
        </button>
        {tools &&
          views.map(([id, key, Icon]) => (
            <button
              key={id}
              type="button"
              aria-current={id === view ? 'page' : undefined}
              onClick={() => navigate(id)}
            >
              <Icon />
              {t(key)}
            </button>
          ))}
      </nav>
      <button
        type="button"
        className="rail-settings"
        onClick={() => {
          close();
          settings();
        }}
      >
        <Settings2 />
        {t('desk.connections')}
      </button>
    </aside>
  );
}
