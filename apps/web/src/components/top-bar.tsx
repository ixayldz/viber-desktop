import {
  Bell,
  ChevronDown,
  Command,
  FolderGit2,
  Moon,
  PanelLeft,
  PanelRight,
  Sun,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../store/app-store';

export function TopBar({
  open,
  toggleLeft,
  toggleRight,
  light,
  theme,
}: {
  open: () => void;
  toggleLeft: () => void;
  toggleRight: () => void;
  light: boolean;
  theme: () => void;
}) {
  const { t } = useTranslation();
  const projects = useAppStore((s) => s.projects);
  const selectedProjectId = useAppStore((s) => s.selectedProjectId);
  const selectProject = useAppStore((s) => s.selectProject);
  const mainView = useAppStore((s) => s.mainView);
  const thread = useAppStore((s) => s.selectedThreadId);
  const pendingApprovalsByThread = useAppStore((s) => s.pendingApprovalsByThread);

  const pendingCount = Object.values(pendingApprovalsByThread).reduce(
    (sum, arr) => sum + arr.length,
    0,
  );

  return (
    <header className="toolbar">
      <button type="button" aria-label={t('desk.sidebar')} onClick={toggleLeft}>
        <PanelLeft />
      </button>
      {projects.length > 0 ? (
        <label className="picker">
          <FolderGit2 />
          <span className="truncate">{projects.find((p) => p.id === selectedProjectId)?.name}</span>
          <ChevronDown />
          <select
            aria-label={t('sidebar.projects')}
            value={selectedProjectId ?? ''}
            onChange={(e) => selectProject(e.target.value)}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span className="muted">{t('desk.workspace')}</span>
      )}
      <span className="grow" />
      <button type="button" onClick={open} aria-label={t('nav.commandPalette')}>
        <Command />
        <span className="wide">Ctrl K</span>
      </button>
      <button type="button" aria-label={t('desk.theme')} onClick={theme}>
        {light ? <Moon /> : <Sun />}
      </button>
      <button
        type="button"
        className={pendingCount ? 'attention' : ''}
        aria-label={t('nav.approvals') + ' ' + pendingCount}
        hidden={!pendingCount}
        onClick={() =>
          void useAppStore
            .getState()
            .selectThread(Object.values(pendingApprovalsByThread).flat()[0]?.threadId ?? null)
        }
      >
        <Bell />
        {pendingCount || ''}
      </button>
      {thread && mainView === 'threads' && (
        <button type="button" aria-label={t('desk.details')} onClick={toggleRight}>
          <PanelRight />
        </button>
      )}
    </header>
  );
}
