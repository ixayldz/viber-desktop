import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import i18next from 'i18next';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { errorText, messageOf, turkish } from '../src/lib/error-text';

beforeAll(async () => void (await i18next.init({ lng: 'tr', resources: {} })));
afterAll(async () => void (await i18next.changeLanguage('en')));

it('translates known messages, copies names and keeps the rest', async () => {
  expect(errorText('Workspace busy')).toContain('görevin bitmesini bekle');
  expect(errorText('The branch viber-desktop/x already exists')).toMatch(
    /^viber-desktop\/x dalı zaten var/,
  );
  expect(errorText('Invalid MCP configuration: C:\\a\\mcp.json')).toContain('C:\\a\\mcp.json');
  expect(errorText('fatal: something from Git')).toBe('fatal: something from Git');
  expect(messageOf(new Error('No changes'))).toBe('Kaydedilecek değişiklik yok.');
  await i18next.changeLanguage('en');
  expect(errorText('Workspace busy')).toBe('Workspace busy');
});

it('only translates messages that still exist', () => {
  const root = join(import.meta.dirname, '../../..');
  const packages = readdirSync(join(root, 'packages')).map((name) => `packages/${name}`);
  const adapters = readdirSync(join(root, 'packages/adapters')).map(
    (name) => `packages/adapters/${name}`,
  );
  const folders = ['apps/daemon', ...packages, ...adapters]
    .map((folder) => `${folder}/src`)
    .concat('apps/web/src/lib')
    .filter((folder) => existsSync(join(root, folder)));
  const source = folders
    .flatMap((folder) =>
      readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
        .filter((f) => f.endsWith('.ts') && !f.includes('error-text'))
        .map((f) => readFileSync(join(root, folder, f), 'utf8')),
    )
    .join('\n');
  const gone = Object.keys(turkish).filter(
    (message) => !message.split('{name}').every((part) => source.includes(part.trim())),
  );
  expect(gone).toEqual([]);
});
