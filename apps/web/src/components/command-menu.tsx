import type { ProviderCommand, ProviderId } from '@viber-desktop/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { rpcClient } from '../store/app-store';

export const commands: Array<[name: string, scope?: 'new' | 'task']> = [
  ['/plan'],
  ['/model'],
  ['/mode'],
  ['/team'],
  ['/review', 'task'],
  ['/handoff', 'task'],
  ['/arena'],
  ['/pipeline'],
  ['/memory'],
  ['/mcp'],
];
const known = new Map<string, { at: number; list: ProviderCommand[] }>();

// Asking starts the provider's program, so the answer is kept for a few minutes.
function useProviderCommands(projectId: string | null, provider: ProviderId) {
  const key = `${projectId} ${provider}`;
  const [loaded, setLoaded] = useState<{ key: string; list: ProviderCommand[] }>();
  useEffect(() => {
    const cached = known.get(key);
    if (!projectId) return setLoaded({ key, list: [] });
    if (cached && Date.now() - cached.at < 300_000) return setLoaded({ key, list: cached.list });
    let current = true;
    void rpcClient
      .call<ProviderCommand[]>('provider.commands', { projectId, provider })
      .catch(() => [])
      .then((list) => {
        if (list.length) known.set(key, { at: Date.now(), list });
        if (current) setLoaded({ key, list });
      });
    return () => {
      current = false;
    };
  }, [projectId, provider, key]);
  return loaded?.key === key ? loaded.list : undefined;
}

export function CommandMenu({
  text,
  task,
  projectId,
  provider,
  run,
  insert,
}: {
  text: string;
  task: boolean;
  projectId: string | null;
  provider: ProviderId;
  run: (command: string) => void;
  insert: (command: string) => void;
}) {
  const { t } = useTranslation();
  const own = useProviderCommands(projectId, provider);
  const wanted = text.toLowerCase();
  const matches = (name: string) => name.toLowerCase().startsWith(wanted);
  const listed = (own ?? []).filter(
    (c) => matches(`/${c.name}`) && !commands.some(([name]) => name === `/${c.name}`),
  );
  return (
    <div className="slash">
      {commands
        .filter(([c, scope]) => matches(c) && (!scope || (scope === 'task') === task))
        .map(([c]) => (
          <button type="button" key={c} data-choice={c} onClick={() => run(c)}>
            {c} <small>{t(`slash.${c.slice(1)}`)}</small>
          </button>
        ))}
      {(!own || listed.length > 0) && <h4>{t('providerNames.' + provider)}</h4>}
      {!own && <small className="muted">{t('desk.loading')}</small>}
      {listed.map(({ name, description, hint }) => (
        <button
          type="button"
          key={name}
          data-choice={`/${name}`}
          title={description}
          onClick={() => insert(`/${name} `)}
        >
          /{name}
          {hint && <i> {hint}</i>} <small>{description}</small>
        </button>
      ))}
    </div>
  );
}
