import type { McpServerEntry, McpServerInfo } from '@viber-desktop/contracts';
import { Globe, Plug, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { rpcClient } from '../store/app-store';

const pairs = (text: string, separator: RegExp) =>
  Object.fromEntries(
    text
      .split('\n')
      .map((line) => line.split(separator))
      .filter(([name, ...rest]) => name?.trim() && rest.length)
      .map(([name = '', ...rest]) => [name.trim(), rest.join('=').trim()]),
  );
// Splits like a shell does for simple cases, so that paths with spaces can be quoted.
const words = (text: string) =>
  Array.from(text.matchAll(/"([^"]*)"|(\S+)/g), (m) => m[1] ?? m[2] ?? '');

export function McpServers({ projectId }: { projectId: string | null }) {
  const { t } = useTranslation();
  const [list, setList] = useState<McpServerInfo[]>([]);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [secrets, setSecrets] = useState('');
  const remote = /^https?:\/\//.test(target.trim());
  const load = useCallback(
    () =>
      rpcClient
        .call<McpServerInfo[]>('mcp.list', projectId ? { projectId } : {})
        .then(setList)
        .catch((e) => setError(messageOf(e))),
    [projectId],
  );
  useEffect(() => {
    void load();
  }, [load]);
  async function save(id: string, server: Partial<McpServerEntry> | null) {
    setError('');
    try {
      await rpcClient.call('mcp.save', { name: id, server });
      await load();
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    }
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    const [command, ...args] = words(target.trim());
    const server = remote
      ? { url: target.trim(), headers: pairs(secrets, /:/) }
      : { command, args, env: pairs(secrets, /=/) };
    if (!(await save(name.trim(), server))) return;
    setName('');
    setTarget('');
    setSecrets('');
  }
  return (
    <main className="page">
      <h1>{t('mcp.title')}</h1>
      <p className="muted">{t('mcp.help')}</p>
      {list.map((s) => (
        <div className="row-card" key={s.name}>
          {s.source === 'builtin' ? <Globe /> : <Plug />}
          <span>
            <strong>{s.source === 'builtin' ? t('browser.title') : s.name}</strong>
            {s.source === 'builtin' ? <small>{t('browser.help')}</small> : <code>{s.target}</code>}
            {s.secrets.length > 0 && <small>{s.secrets.join(', ')}</small>}
          </span>
          {s.source === 'project' ? (
            <small>{t('mcp.project')}</small>
          ) : (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={s.enabled}
                  aria-label={`${t('mcp.enabled')} ${s.source === 'builtin' ? t('browser.title') : s.name}`}
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    setList(list.map((x) => (x === s ? { ...x, enabled } : x)));
                    void save(s.name, { disabled: !enabled }).then((ok) =>
                      ok ? undefined : load(),
                    );
                  }}
                />{' '}
                {t('mcp.enabled')}
              </label>
              {s.source === 'user' && (
                <button
                  type="button"
                  aria-label={`${t('flow.remove')} ${s.name}`}
                  onClick={() => {
                    if (confirm(`${t('mcp.removeConfirm')} ${s.name}`)) void save(s.name, null);
                  }}
                >
                  <Trash2 />
                </button>
              )}
            </>
          )}
        </div>
      ))}
      {!list.some((s) => s.source !== 'builtin') && <p className="muted">{t('mcp.none')}</p>}
      <form className="stack" onSubmit={(e) => void add(e)}>
        <h2>{t('mcp.add')}</h2>
        <label>
          {t('mcp.name')}
          <input
            required
            pattern="[A-Za-z0-9_\-]{1,64}"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="github"
          />
        </label>
        <label>
          {t('mcp.target')}
          <input
            required
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="npx -y @modelcontextprotocol/server-…  /  https://…"
          />
        </label>
        <label>
          {t(remote ? 'mcp.headers' : 'mcp.env')}
          <textarea
            rows={2}
            value={secrets}
            onChange={(e) => setSecrets(e.target.value)}
            placeholder={remote ? 'Authorization: Bearer …' : 'API_KEY=…'}
          />
        </label>
        <button type="submit" className="primary">
          {t('mcp.save')}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
