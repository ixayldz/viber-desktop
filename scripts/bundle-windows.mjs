import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
const { DesktopProviderSchema } = await import('../packages/contracts/dist/index.js');
const { CodexAdapter } = await import('../packages/adapters/codex/dist/index.js');
const { ClaudeAdapter } = await import('../packages/adapters/claude/dist/index.js');
const { AntigravityAdapter } = await import('../packages/adapters/acp/dist/index.js');
const providers = [new CodexAdapter(), new ClaudeAdapter(), new AntigravityAdapter()].map(
  ({ id, login, desktop }) => DesktopProviderSchema.parse({ id, login, ...desktop }),
);
writeFileSync('apps/daemon/dist/providers.json', JSON.stringify(providers));
const notices = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  if (!input.includes('node_modules/')) continue;
  for (
    let dir = dirname(resolve(input));
    dir !== dirname(dir) && dir !== process.cwd();
    dir = dirname(dir)
  ) {
    if (!existsSync(join(dir, 'package.json'))) continue;
    const file = readdirSync(dir).find((n) => /^licen[cs]e(\..*)?$/i.test(n));
    if (file) {
      notices.add(readFileSync(join(dir, file), 'utf8'));
      break;
    }
  }
}
writeFileSync('apps/daemon/dist/THIRD-PARTY.txt', [...notices].join('\n\n'));
cpSync('packages/db/drizzle', 'apps/daemon/drizzle', { recursive: true });
