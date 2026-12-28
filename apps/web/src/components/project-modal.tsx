import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../store/app-store';

export function ProjectModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const addProject = useAppStore((s) => s.addProject);
  const listDirs = useAppStore((s) => s.listDirs);

  const [rootPath, setRootPath] = useState('');
  const [name, setName] = useState('');
  const [dirs, setDirs] = useState<Array<{ name: string; path: string }>>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    let active = true;
    void listDirs(rootPath)
      .then((res) => {
        if (active)
          setDirs([
            ...(res.parent && res.parent !== res.path ? [{ name: '..', path: res.parent }] : []),
            ...res.dirs,
          ]);
      })
      .catch(() => {
        if (active) setDirs([]);
      });
    return () => {
      active = false;
    };
  }, [open, rootPath, listDirs]);

  useEffect(() => {
    if (open) document.querySelector<HTMLInputElement>('#project-path')?.focus();
  }, [open]);
  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await addProject(rootPath.trim(), name.trim() || undefined);
      setRootPath('');
      setName('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t('projectModal.title')}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4"
      >
        <h2 className="text-sm font-semibold text-zinc-100">{t('projectModal.title')}</h2>

        <div className="space-y-1">
          <label htmlFor="project-path" className="block text-xs text-zinc-400">
            {t('projectModal.pathLabel')}
          </label>
          <input
            id="project-path"
            type="text"
            required
            value={rootPath}
            onChange={(e) => setRootPath(e.target.value)}
            placeholder={t('projectModal.pathPlaceholder')}
            data-testid="project-path-input"
            className="w-full rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
          />
        </div>

        {dirs.length > 0 && (
          <div className="space-y-1">
            <span className="block text-[11px] text-zinc-500">{t('projectModal.browseHint')}</span>
            <div className="max-h-28 overflow-y-auto rounded border border-zinc-800 bg-zinc-950 p-1">
              {dirs.map((d) => (
                <button
                  key={d.path}
                  type="button"
                  onClick={() => setRootPath(d.path)}
                  className="block w-full truncate rounded px-2 py-1 text-left font-mono text-[11px] text-zinc-300 hover:bg-zinc-800"
                >
                  {d.name === '..' ? '↑ ' + d.path : d.path}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-1">
          <label htmlFor="project-name" className="block text-xs text-zinc-400">
            {t('projectModal.nameLabel')}
          </label>
          <input
            id="project-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('projectModal.namePlaceholder')}
            data-testid="project-name-input"
            className="w-full rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
          />
        </div>

        {error && <p className="text-xs text-red-400">{error}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
          >
            {t('projectModal.cancel')}
          </button>
          <button
            type="submit"
            data-testid="project-submit-button"
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
          >
            {t('projectModal.submit')}
          </button>
        </div>
      </form>
    </div>
  );
}
