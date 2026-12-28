import { spawn } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { startDaemon } from '../apps/daemon/dist/daemon.js';

function open(url) {
  const win = process.platform === 'win32';
  const executable = win
    ? join(process.env.SystemRoot, 'System32', 'rundll32.exe')
    : process.platform === 'darwin'
      ? 'open'
      : 'xdg-open';
  const child = spawn(executable, win ? ['url.dll,FileProtocolHandler', url] : [url], {
    shell: false,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.on('error', () => console.error('Open http://127.0.0.1:7420'));
  child.unref();
}
const arg = process.argv.indexOf('--port');
const port = arg === -1 ? 7420 : Number(process.argv[arg + 1]);
const desktop = !process.argv.includes('--web');
if (!Number.isInteger(port) || port < (desktop ? 0 : 1) || port > 65535)
  throw Error('Invalid port');
const local = 'http://127.0.0.1:' + port;
try {
  const d = await startDaemon({
    nativeProviders: !process.argv.includes('--demo-only'),
    port,
  });
  console.log('Viber Desktop · ' + d.httpUrl + ' · Ctrl+C');
  if (!desktop && !process.argv.includes('--headless')) open(d.launchUrl());
  const request = join(
    d.paths.runDir,
    'stop-' + process.pid + '-' + JSON.parse(readFileSync(d.paths.lockPath, 'utf8')).startedAt,
  );
  const watcher = setInterval(() => {
    if (!existsSync(request)) return;
    try {
      unlinkSync(request);
    } catch {
      return;
    }
    void shutdown();
  }, 1000);
  watcher.unref();
  const shutdown = async () => {
    clearInterval(watcher);
    await d.stop();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  if (desktop || !String(error).includes('already running')) throw error;
  const response = await fetch(local + '/api/health', {
    redirect: 'error',
    signal: AbortSignal.timeout(2500),
  });
  if (!response.ok || !(await response.json()).ok) throw error;
  if (!desktop && !process.argv.includes('--headless')) open(local);
}
