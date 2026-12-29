import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';

const result = await build({
  metafile: true,
  entryPoints: ['scripts/open.mjs'],
  outfile: 'apps/daemon/dist/windows.mjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  external: ['better-sqlite3', 'playwright', 'node-pty'],
  banner: {
    js: "import {createRequire as makeRequire} from 'node:module';import {fileURLToPath as toFile} from 'node:url';const require=makeRequire(import.meta.url), __filename=toFile(import.meta.url), __dirname=toFile(new URL('.',import.meta.url));",
  },
});
// Started by Claude Code, Codex and Antigravity, so it stays small.
await build({
  entryPoints: ['apps/daemon/dist/memory-stdio.js'],
  outfile: 'apps/daemon/dist/memory-mcp.mjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
});
const { DesktopProviderSchema } = await import('../packages/contracts/dist/index.js');
const { CodexAdapter } = await import('../packages/adapters/codex/dist/index.js');
const { ClaudeAdapter } = await import('../packages/adapters/claude/dist/index.js');
const { AntigravityAdapter } = await import('../packages/adapters/acp/dist/index.js');
const providers = [new CodexAdapter(), new ClaudeAdapter(), new AntigravityAdapter()].map(
  ({ id, login, desktop }) => DesktopProviderSchema.parse({ id, login, ...desktop }),
);
writeFileSync('apps/daemon/dist/providers.json', JSON.stringify(providers));
const notices = new Set();
function note(dir) {
  if (!existsSync(join(dir, 'package.json'))) return false;
  const file = readdirSync(dir).find((n) => /^licen[cs]e(\..*)?$/i.test(n));
  if (file) notices.add(readFileSync(join(dir, file), 'utf8'));
  return Boolean(file);
}
for (const input of Object.keys(result.metafile.inputs)) {
  if (!input.includes('node_modules/')) continue;
  for (
    let dir = dirname(resolve(input));
    dir !== dirname(dir) && dir !== process.cwd();
    dir = dirname(dir)
  )
    if (note(dir)) break;
}
// The pages are built by Vite, so the libraries in them come from the dependency list.
const seen = new Set();
function dependencies(source) {
  const { dependencies: names = {} } = JSON.parse(
    readFileSync(join(source, 'package.json'), 'utf8'),
  );
  for (const name of Object.keys(names)) {
    let dir = source;
    while (dir !== dirname(dir) && !existsSync(join(dir, 'node_modules', name, 'package.json')))
      dir = dirname(dir);
    if (dir === dirname(dir)) throw new Error('Missing dependency ' + name);
    const path = realpathSync(join(dir, 'node_modules', name));
    if (seen.has(path)) continue;
    seen.add(path);
    if (path.includes('node_modules') && !note(path)) console.warn('No licence text in ' + name);
    dependencies(path);
  }
}
dependencies(resolve('apps/web'));
writeFileSync('apps/daemon/dist/THIRD-PARTY.txt', [...notices].join('\n\n'));
cpSync('packages/db/drizzle', 'apps/daemon/drizzle', { recursive: true });
