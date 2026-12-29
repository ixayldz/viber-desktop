import type { AppSettings, ProviderId } from '@viber-desktop/contracts';
import { ArrowUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { rpcClient, useAppStore } from '../store/app-store';

const all: ProviderId[] = ['claude', 'codex', 'acp'];
// Which models go on by themselves when a quota is used up, and in which order.
export function FallbackOrder() {
  const project = useAppStore((s) => s.projects.find((p) => p.id === s.selectedProjectId));
  return project ? (
    <ProjectOrder key={project.id} projectId={project.id} name={project.name} />
  ) : null;
}
function ProjectOrder({ projectId, name }: { projectId: string; name: string }) {
  const [saving, setSaving] = useState(false);
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<ProviderId[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    rpcClient
      .call<AppSettings>('settings.get', { projectId })
      .then((s) => active && setChosen(s.fallback))
      .catch((e) => active && setError(messageOf(e)));
    return () => {
      active = false;
    };
  }, [projectId]);
  async function save(fallback: ProviderId[]) {
    const before = chosen;
    setChosen(fallback);
    setError('');
    try {
      setSaving(true);
      await rpcClient.call('settings.set', { projectId, fallback });
    } catch (e) {
      setChosen(before);
      setError(messageOf(e));
    } finally {
      setSaving(false);
    }
  }
  if (!chosen) return error ? <p role="alert">{error}</p> : null;
  const rows = [...chosen, ...all.filter((p) => !chosen.includes(p))];
  return (
    <fieldset disabled={saving} className="connection fallback" data-testid="fallback-order">
      <legend>
        {t('fallback.title')} · {name}
      </legend>
      <p className="muted">{t('fallback.help')}</p>
      {rows.map((provider) => {
        const at = chosen.indexOf(provider);
        const name = t(`providerNames.${provider}`);
        return (
          <div key={provider}>
            <label>
              <input
                type="checkbox"
                checked={at >= 0}
                onChange={() =>
                  void save(at >= 0 ? chosen.filter((p) => p !== provider) : [...chosen, provider])
                }
              />
              {at >= 0 && <b>{at + 1}.</b>} {name}
            </label>
            {at > 0 && (
              <button
                type="button"
                aria-label={t('fallback.up', { name })}
                onClick={() => {
                  const next = chosen.filter((p) => p !== provider);
                  next.splice(at - 1, 0, provider);
                  void save(next);
                }}
              >
                <ArrowUp />
              </button>
            )}
          </div>
        );
      })}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
