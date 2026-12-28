import '@xterm/xterm/css/xterm.css';
import type { TerminalView } from '@viber-desktop/contracts';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { rpcClient } from '../store/app-store';

export default function TerminalPanel({ threadId }: { threadId: string }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [ended, setEnded] = useState(false);
  const [round, restart] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round opens a new shell.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const style = getComputedStyle(document.documentElement);
    const color = (name: string) => style.getPropertyValue(name).trim();
    const terminal = new Terminal({
      fontSize: 12.5,
      fontFamily: '"JetBrains Mono", Consolas, monospace',
      cursorBlink: true,
      scrollback: 5000,
      theme: {
        background: color('--bg'),
        foreground: color('--ink'),
        cursor: color('--accent'),
        selectionBackground: '#3f8f7f66',
      },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(el);
    fit.fit();
    let id = '';
    let active = true;
    const send = (method: string, params: object) =>
      void rpcClient.call(method, { terminalId: id, ...params }).catch(() => {});
    // Output can arrive before the reply that names this terminal.
    const early: Array<{ terminalId: string; data: string }> = [];
    const stop = rpcClient.onNotification((method, params) => {
      const p = params as { terminalId: string; data: string };
      if (method === 'terminal.data') {
        if (!id) early.push(p);
        else if (p.terminalId === id) terminal.write(p.data);
      } else if (method === 'terminal.exit' && p.terminalId === id) setEnded(true);
    });
    setEnded(false);
    setError('');
    void rpcClient
      .call<TerminalView>('terminal.open', {
        threadId,
        cols: Math.max(2, terminal.cols),
        rows: Math.max(2, terminal.rows),
      })
      .then((view) => {
        if (!active) return;
        id = view.terminalId;
        terminal.write(view.output);
        for (const p of early)
          if (p.terminalId === id && !view.output.endsWith(p.data)) terminal.write(p.data);
        terminal.focus();
      })
      .catch((e) => active && setError(messageOf(e)));
    terminal.onData((data) => id && send('terminal.input', { data }));
    terminal.onResize(({ cols, rows }) => id && send('terminal.resize', { cols, rows }));
    // Ctrl+C copies while text is selected, as in other terminals on Windows.
    terminal.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !e.ctrlKey || e.key.toLowerCase() !== 'c') return true;
      if (!terminal.hasSelection()) return true;
      void navigator.clipboard.writeText(terminal.getSelection());
      terminal.clearSelection();
      return false;
    });
    const resize = new ResizeObserver(() => el.clientWidth > 40 && fit.fit());
    resize.observe(el);
    return () => {
      active = false;
      resize.disconnect();
      stop();
      terminal.dispose();
    };
  }, [threadId, round]);
  return (
    <div className="terminal-panel">
      {error && <p role="alert">{error}</p>}
      {ended && (
        <p>
          {t('terminal.ended')}{' '}
          <button type="button" className="chip" onClick={() => restart(round + 1)}>
            {t('terminal.restart')}
          </button>
        </p>
      )}
      <div ref={box} data-testid="terminal" />
    </div>
  );
}
