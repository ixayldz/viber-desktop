import { accessSync, chmodSync, constants, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import {
  createPrefixedId,
  type TerminalId,
  type TerminalView,
  ViberError,
} from '@viber-desktop/contracts';
import type { IPty } from 'node-pty';
import type { RpcClientContext } from './rpc-router.js';

const kept = 200_000;
interface Terminal {
  id: TerminalId;
  pty: IPty;
  output: string;
  clients: Set<RpcClientContext>;
}
function shell(): [string, string[]] {
  if (process.platform !== 'win32') return [process.env.SHELL ?? 'bash', ['-l']];
  const modern = `${process.env.ProgramFiles}\\PowerShell\\7\\pwsh.exe`;
  return [existsSync(modern) ? modern : 'powershell.exe', ['-NoLogo']];
}

// The npm package of node-pty lacks the execute permission on its macOS helper, and every shell then
// fails with "posix_spawnp failed". See https://github.com/microsoft/node-pty/issues/850.
function repairHelper(entry: string) {
  const folder = join(dirname(entry), '..', 'prebuilds', `darwin-${process.arch}`);
  const helper = join(folder, 'spawn-helper');
  if (process.platform !== 'darwin' || !existsSync(helper)) return;
  try {
    accessSync(helper, constants.X_OK);
  } catch {
    chmodSync(helper, 0o755);
  }
}

// One shell per task, in the folder of that task. It keeps running while the page is closed or
// shows another task, and ends with the daemon.
export class Terminals {
  private readonly byKey = new Map<string, Terminal>();

  open(
    client: RpcClientContext,
    key: string,
    { cwd, cols, rows }: { cwd: string; cols: number; rows: number },
  ): TerminalView {
    let terminal = this.byKey.get(key);
    if (terminal) terminal.pty.resize(cols, rows);
    else {
      if (this.byKey.size >= 12)
        throw new ViberError('INVALID_STATE', 'Close a terminal before opening another one');
      terminal = this.start(key, { cwd, cols, rows });
    }
    const { id, clients, output } = terminal;
    clients.add(client);
    client.subscriptions.set(`terminal:${id}`, () => clients.delete(client));
    return { terminalId: id, output };
  }

  private start(key: string, size: { cwd: string; cols: number; rows: number }): Terminal {
    // Loaded on first use, so that a missing native module only affects the terminal.
    const require = createRequire(import.meta.url);
    repairHelper(require.resolve('node-pty'));
    const { spawn } = require('node-pty') as typeof import('node-pty');
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => !/^(VIBER_DESKTOP_|npm_|NODE_ENV$)/i.test(name),
      ),
    );
    const [file, args] = shell();
    const pty = spawn(file, args, { ...size, name: 'xterm-256color', env });
    const terminal: Terminal = {
      id: createPrefixedId('trm', Date.now()) as TerminalId,
      pty,
      output: '',
      clients: new Set(),
    };
    const { id: terminalId, clients } = terminal;
    pty.onData((data) => {
      terminal.output = (terminal.output + data).slice(-kept);
      for (const client of clients) client.sendNotification('terminal.data', { terminalId, data });
    });
    pty.onExit(({ exitCode }) => {
      if (this.byKey.get(key) === terminal) this.byKey.delete(key);
      for (const client of clients) {
        client.subscriptions.delete(`terminal:${terminalId}`);
        client.sendNotification('terminal.exit', { terminalId, exitCode });
      }
    });
    this.byKey.set(key, terminal);
    return terminal;
  }

  get(id: TerminalId): IPty {
    const terminal = [...this.byKey.values()].find((x) => x.id === id);
    if (!terminal) throw new ViberError('NOT_FOUND', 'The terminal has ended');
    return terminal.pty;
  }
  close(id: TerminalId) {
    this.get(id).kill();
  }
  closeFor(key: string) {
    this.byKey.get(key)?.pty.kill();
  }
  closeAll() {
    for (const { pty } of this.byKey.values()) pty.kill();
    this.byKey.clear();
  }
}
