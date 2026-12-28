import { once } from 'node:events';
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import type { Item, MemoryStatus, Project, Thread, TrustStatus } from '@viber-desktop/contracts';
import { spawn } from 'cross-spawn';

function script(name: string) {
  return fileURLToPath(new URL('../../../scripts/' + name + '.mjs', import.meta.url));
}
async function runLauncher(name: string, args: string[]) {
  const proc = spawn(process.execPath, [script(name), ...args], {
    shell: false,
    windowsHide: true,
    stdio: 'inherit',
  });
  const [status] = await once(proc, 'exit');
  return status ?? 1;
}
async function connect(home: string) {
  const lock = join(home, 'run', 'daemon.lock');
  function port() {
    try {
      const data = JSON.parse(readFileSync(lock, 'utf8'));
      if (
        data.host !== '127.0.0.1' ||
        !Number.isSafeInteger(data.pid) ||
        data.pid < 1 ||
        !Number.isInteger(data.port) ||
        data.port < 1 ||
        data.port > 65535
      )
        return;
      process.kill(data.pid, 0);
      return data.port as number;
    } catch {
      return;
    }
  }
  let current = port();
  if (!current) {
    const child = spawn(process.execPath, [script('open'), '--headless'], {
      shell: false,
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env, VIBER_DESKTOP_HOME: home },
    });
    child.unref();
    for (let i = 0; i < 80 && !current; i++) {
      await wait(150);
      current = port();
    }
  }
  if (!current)
    throw Error('Viber Desktop başlatılamadı. ViberDesktop.cmd ile bağlantıyı denetleyin.');
  const socket = new WebSocket('ws://127.0.0.1:' + current + '/rpc');
  try {
    await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
    let id = 0;
    async function rpc<T>(method: string, params: object = {}): Promise<T> {
      const result = once(socket, 'message', { signal: AbortSignal.timeout(30000) });
      socket.send(JSON.stringify({ id: ++id, jsonrpc: '2.0', method, params }));
      const [event] = await result;
      const msg = JSON.parse(event.data);
      if (msg.id !== id || msg.error) throw Error(msg.error?.message ?? 'RPC failed');
      return msg.result;
    }
    await rpc('hello', {
      protocolVersion: 1,
      clientName: 'viber-desktop-cli',
      token: readFileSync(join(home, 'local-token'), 'utf8').trim(),
    });
    return { rpc, close: () => socket.close() };
  } catch (e) {
    socket.close();
    throw e;
  }
}
export async function local(command: string, args: string[]) {
  if (command === 'stop') return runLauncher('stop', []);
  if (command === 'up' && process.platform === 'win32') {
    const desktop = fileURLToPath(new URL('../../../ViberDesktop.exe', import.meta.url));
    const child = spawn(desktop, [], {
      detached: true,
      windowsHide: false,
      shell: false,
      stdio: 'ignore',
    });
    await once(child, 'spawn');
    child.unref();
    return 0;
  }
  if (command === 'up') return runLauncher('open', ['--web']);
  if (command === 'daemon') {
    const { values } = parseArgs({ args, options: { port: { type: 'string', default: '7420' } } });
    return runLauncher('open', ['--headless', '--port', values.port]);
  }
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      provider: { type: 'string', default: 'codex' },
      model: { type: 'string' },
      mode: { type: 'string', default: 'supervised' },
      local: { type: 'boolean' },
      wait: { type: 'boolean' },
      plan: { type: 'boolean' },
      trust: { type: 'boolean' },
      project: { type: 'string' },
    },
  });
  if (command === 'run' && (!positionals[0]?.trim() || positionals.length !== 1))
    throw Error('Tek bir görev metni girin.');
  if (command === 'memory' && !['status', 'sync'].includes(positionals[0] ?? ''))
    throw Error('memory status | sync');
  const rootPath = realpathSync.native(values.project ?? process.cwd());
  const { rpc, close } = await connect(
    process.env.VIBER_DESKTOP_HOME ?? join(homedir(), '.viber-desktop'),
  );
  try {
    if (command === 'gc') {
      console.log(JSON.stringify(await rpc('worktree.gc')));
      return 0;
    }
    const projects = await rpc<Project[]>('project.list');
    const project =
      projects.find((p) => p.rootPath === rootPath) ??
      (await rpc<Project>('project.add', { rootPath }));
    const projectId = project.id;
    if (command === 'memory') {
      const status = await rpc<MemoryStatus>('memory.status', { projectId });
      const result =
        positionals[0] === 'sync'
          ? await rpc<MemoryStatus>('memory.compile', { projectId, revision: status.revision })
          : status;
      console.log(
        JSON.stringify({ bytes: result.bytes, pending: result.pending, drift: result.drift }),
      );
      return 0;
    }
    if (values.provider !== 'mock') {
      const info = await rpc<TrustStatus>('project.trustStatus', { projectId });
      if (!info.trusted) {
        if (!values.trust)
          throw Error(
            'Önce proje ayarlarını inceleyin ve arayüzden onaylayın veya --trust kullanın. ' +
              [...info.files, ...info.setup.commands].join(', '),
          );
        await rpc('project.trust', { projectId, fingerprint: info.fingerprint });
      }
    }
    const { id: threadId } = await rpc<Thread>('thread.start', {
      projectId,
      provider: values.provider,
      model: values.model,
      policy: values.mode,
      workspaceMode: values.local ? 'local' : undefined,
      network: 'off',
      input: { text: positionals[0], planOnly: values.plan },
    });
    console.log(threadId);
    if (!values.wait) return 0;
    let approval = false;
    for (;;) {
      const { thread, items } = await rpc<{ thread: Thread; items: Item[] }>('thread.get', {
        threadId,
      });
      if (!['preparing', 'running', 'awaiting_approval'].includes(thread.status)) {
        const last = items.reverse().find((i) => i.type === 'agent_message' || i.type === 'error');
        console.log(
          stripVTControlCharacters(
            last?.type === 'agent_message'
              ? last.text
              : last?.type === 'error'
                ? last.message
                : thread.status,
          ),
        );
        return thread.status === 'idle' ? 0 : 1;
      }
      if (!approval && thread.status === 'awaiting_approval')
        console.error('Viber Desktop arayüzünde onay bekleniyor.');
      approval = thread.status === 'awaiting_approval';
      await wait(700);
    }
  } finally {
    close();
  }
}
