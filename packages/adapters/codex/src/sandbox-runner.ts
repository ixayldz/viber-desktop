// Runs inside the sandbox, under another Windows account. It has to be plain JavaScript without
// files of its own, because that account cannot read the folder of Viber Desktop.
export const runner = String.raw`
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const say = (message) => process.stdout.write(JSON.stringify(message) + '\n');
const shell = process.env.VIBER_DESKTOP_SHELL;
const secret = process.env.VIBER_DESKTOP_PRIVATE;
delete process.env.VIBER_DESKTOP_SHELL;
delete process.env.VIBER_DESKTOP_PRIVATE;
const children = new Map();
const kill = (child) => {
  if (child.exitCode !== null) return;
  if (process.platform === 'win32')
    spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
      ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  // The shell leads a group of its own, see detached below.
  else return void works(() => process.kill(-child.pid, 'SIGKILL'));
  child.kill('SIGKILL');
};
function start({ id, command, has }) {
  const script = has
    ? 'for p in "$@"; do command -v -- "$p" >/dev/null || exit 1; done'
    : 'c=$VIBER_DESKTOP_COMMAND; unset VIBER_DESKTOP_COMMAND; eval "$c"';
  const child = spawn(shell, ['-c', script, 'viber-desktop', ...(has || [])], {
    windowsHide: true,
    detached: process.platform !== 'win32',
    env: { ...process.env, ...(has ? {} : { VIBER_DESKTOP_COMMAND: command }) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.set(id, child);
  for (const stream of [child.stdout, child.stderr]) {
    const decoder = new StringDecoder('utf8');
    stream.on('data', (chunk) => {
      const output = decoder.write(chunk);
      if (output) say({ id, output });
    });
  }
  let over = false;
  const end = (exit) => {
    if (over) return;
    over = true;
    children.delete(id);
    say({ id, exit });
  };
  child.on('error', () => end(127));
  child.on('exit', (code) => {
    // A process left in the background can keep the pipes open.
    setTimeout(() => end(code), 500).unref();
  });
  child.on('close', (code) => end(code));
}
let rest = '';
process.stdin.on('data', (chunk) => {
  rest += chunk;
  for (let at = rest.indexOf('\n'); at >= 0; at = rest.indexOf('\n')) {
    const line = rest.slice(0, at);
    rest = rest.slice(at + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.stop) {
      const child = children.get(message.id);
      if (child) kill(child);
    } else start(message);
  }
});
process.stdin.on('end', () => {
  for (const child of children.values()) kill(child);
  process.exit(0);
});
const works = (action) => {
  try {
    action();
    return true;
  } catch {
    return false;
  }
};
const outside = path.join(path.dirname(process.cwd()), '.viber-desktop-' + process.pid);
const writesOutside = works(() => fs.writeFileSync(outside, ''));
if (writesOutside) works(() => fs.rmSync(outside));
say({
  ready: true,
  user: os.userInfo().username,
  readsPrivate: works(() => fs.readFileSync(secret)),
  writesOutside,
});
`;
