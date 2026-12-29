import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const target = resolve(process.argv[2]);
mkdirSync(target);
const installed = new Map();
function locate(source, name) {
  for (let dir = source; dir !== dirname(dir); dir = dirname(dir)) {
    const path = join(dir, 'node_modules', name);
    if (existsSync(join(path, 'package.json'))) return realpathSync(path);
    if (dir === root) break;
  }
}
function pack(source, dest) {
  const pkg = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
  const copy = (name) => cpSync(join(source, name), join(dest, name), { recursive: true });
  if (pkg.name === '@viber-desktop/daemon') {
    for (const path of [
      'package.json',
      'dist/windows.mjs',
      'dist/memory-mcp.mjs',
      'dist/THIRD-PARTY.txt',
      'dist/paths.js',
    ])
      copy(path);
    pkg.dependencies = { playwright: true, 'better-sqlite3': true, 'node-pty': true };
  } else if (pkg.name === 'better-sqlite3') {
    for (const name of ['LICENSE', 'lib', 'package.json', 'prebuilds/win32-x64.node']) copy(name);
  } else if (pkg.name === 'node-pty') {
    for (const name of ['LICENSE', 'lib', 'package.json']) copy(name);
    const native = 'prebuilds/win32-x64';
    cpSync(join(source, native), join(dest, native), {
      recursive: true,
      filter: (p) => !p.endsWith('.pdb'),
    });
    pkg.dependencies = {};
  } else {
    cpSync(source, dest, {
      recursive: true,
      filter: (p) => !['.git', 'node_modules', '.npmrc', '.env'].includes(basename(p)),
    });
  }
  for (const name of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
    const src = locate(source, name);
    if (!src) {
      if (pkg.optionalDependencies?.[name]) continue;
      throw Error('Missing dependency ' + name);
    }
    let out = join(target, 'node_modules', name);
    if (installed.get(out) === src) continue;
    if (installed.has(out)) out = join(dest, 'node_modules', name);
    installed.set(out, src);
    pack(src, out);
  }
}
for (const path of [
  'ViberDesktop.exe',
  'LICENSE',
  'apps/daemon/drizzle',
  'scripts/stop.mjs',
  'fixtures/mock-scenarios',
  'apps/web/dist',
])
  cpSync(join(root, path), join(target, path), { recursive: true });
pack(join(root, 'apps/daemon'), join(target, 'apps/daemon'));
