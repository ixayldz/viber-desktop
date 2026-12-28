import type { AppStatus, Item } from '@viber-desktop/contracts';
import { ExternalLink, Play, RefreshCw, Square } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { rpcClient } from '../store/app-store';

const local = /https?:\/\/(?:localhost|127\.0\.0\.1):\d+[^\s"'`)<>\]]*/g;
const last = new Map<string, string>();

// Starts and stops the app of the task, whether the person or a model started it.
function AppBar({ threadId, onUrl }: { threadId: string; onUrl: (url: string) => void }) {
  const { t } = useTranslation();
  const [app, setApp] = useState<AppStatus>();
  const [command, setCommand] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const shown = useRef('');
  const open = useRef(onUrl);
  open.current = onUrl;
  const show = useCallback((next: AppStatus) => {
    setApp(next);
    const url = next.url ?? '';
    if (url && url !== shown.current) open.current(url);
    shown.current = url;
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    async function look() {
      const next = await rpcClient.call<AppStatus>('app.status', { threadId }).catch(() => null);
      if (!active) return;
      if (next) show(next);
      timer = setTimeout(look, 1500);
    }
    void look();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [threadId, show]);
  async function run(method: 'app.start' | 'app.stop', params: object = {}) {
    setBusy(true);
    setError('');
    try {
      show(await rpcClient.call<AppStatus>(method, { threadId, ...params }));
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(false);
  }
  const text = command ?? app?.command ?? app?.suggested ?? '';
  return (
    <>
      <form
        className="app-bar"
        onSubmit={(e) => {
          e.preventDefault();
          void run(app?.running ? 'app.stop' : 'app.start', { command: text.trim() });
        }}
      >
        <input
          value={app?.running ? app.command : text}
          readOnly={app?.running}
          aria-label={t('runner.command')}
          placeholder="npm run dev"
          onChange={(e) => setCommand(e.target.value)}
        />
        {app?.running ? (
          <button type="submit" className="chip">
            <Square /> {t('runner.stop')}
          </button>
        ) : (
          <button type="submit" className="chip" disabled={busy || !text.trim()}>
            <Play /> {t(busy ? 'runner.starting' : 'runner.run')}
          </button>
        )}
      </form>
      {error && <p role="alert">{error}</p>}
      {app?.command && (
        <details open={!app.running && !!app.exitCode}>
          <summary>
            {app.running
              ? t('runner.running')
              : app.exitCode === undefined
                ? t('runner.stopped')
                : t('runner.ended', { code: app.exitCode })}
          </summary>
          <pre>{app.output?.slice(-8000)}</pre>
        </details>
      )}
    </>
  );
}

// Shows a page from a development server on this computer next to the conversation.
export function PreviewPanel({ threadId, items }: { threadId: string; items: Item[] }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState(last.get(threadId) ?? '');
  const [text, setText] = useState(url || 'http://localhost:3000');
  const [round, reload] = useState(0);
  const [error, setError] = useState(false);
  const found = useMemo(() => {
    const all = items.flatMap((i) =>
      i.type === 'command'
        ? (i.output.match(local) ?? [])
        : i.type === 'agent_message'
          ? (i.text.match(local) ?? [])
          : [],
    );
    return [...new Set(all)].filter((u) => !u.startsWith(location.origin)).slice(-4);
  }, [items]);
  function go(address: string) {
    const next = /^https?:\/\//.test(address) ? address : `http://${address}`;
    const { hostname, origin } = URL.canParse(next) ? new URL(next) : { hostname: '', origin: '' };
    const ok = ['localhost', '127.0.0.1'].includes(hostname) && origin !== location.origin;
    setError(!ok);
    if (!ok) return;
    last.set(threadId, next);
    setText(next);
    setUrl(next);
    reload((n) => n + 1);
  }
  return (
    <div className="preview-panel">
      <AppBar threadId={threadId} onUrl={go} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          go(text.trim());
        }}
      >
        <button type="submit" aria-label={t('memory.refresh')}>
          <RefreshCw />
        </button>
        <input
          value={text}
          aria-label={t('preview.address')}
          onChange={(e) => setText(e.target.value)}
        />
        {url && (
          <a href={url} target="_blank" rel="noreferrer" aria-label={t('preview.external')}>
            <ExternalLink />
          </a>
        )}
      </form>
      {error && <p role="alert">{t('preview.localOnly')}</p>}
      {found.length > 0 && !url && (
        <div className="found">
          {found.map((u) => (
            <button key={u} type="button" className="chip" onClick={() => go(u)}>
              {u}
            </button>
          ))}
        </div>
      )}
      {url ? (
        <iframe
          key={round}
          src={url}
          title={t('preview.title')}
          sandbox="allow-scripts allow-same-origin allow-forms allow-modals"
        />
      ) : (
        <p className="muted">{t('preview.hint')}</p>
      )}
    </div>
  );
}
