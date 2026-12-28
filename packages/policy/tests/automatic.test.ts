import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planCommand, type Request, withoutMark } from '../src/index.js';

const root = resolve('task');
const ask = (command: string): Request => ({
  kind: 'command',
  summary: command,
  command,
  cwd: root,
  options: ['allow_once', 'deny'],
  providerRef: 1,
});
const plan = (command: string, isApp = false) => planCommand(ask(command), root, isApp);

describe('automatic mode', () => {
  it.each([
    ['rm -rf dist', 'delete'],
    ['Remove-Item -Recurse dist', 'delete'],
    ['find . -name "*.log" -delete', 'delete'],
    ['find . -name x -exec rm {} \\;', 'delete'],
    ['git reset --hard HEAD~1', 'delete'],
    ['git branch -D old', 'delete'],
    ['pnpm exec rimraf dist', 'delete'],
    ['git push origin main', 'publish'],
    ['git -C . push', 'publish'],
    ['bash -c "git push"', 'publish'],
    ['pnpm test && git push', 'publish'],
    ['npm publish', 'publish'],
    ['pnpm run deploy:prod', 'publish'],
    ['gh pr create', 'publish'],
    ['curl https://example.com', 'network'],
    ['echo $(curl https://example.com)', 'network'],
    ['pnpm add zod', 'network'],
    ['pnpm --filter web add zod', 'network'],
    ['yarn', 'network'],
    ['npx some-package', 'network'],
    ['pip install requests', 'network'],
    ['python -m pip install requests', 'network'],
    ['git clone https://example.com/x', 'network'],
    ['sudo ls', 'system'],
    ['taskkill /F /IM node.exe', 'system'],
    ['git config core.hooksPath x', 'system'],
    ['cat .env', 'secrets'],
    ['node read.js ./.env.local', 'secrets'],
  ])('leaves %s to the person', (command, risk) => {
    expect(plan(command)).toMatchObject({ risk, sandbox: false, outside: false });
  });

  it.each([
    'pnpm test',
    'pnpm run test:unit -- --watch=false',
    'npx vitest run',
    'pnpm format',
    'cargo test',
    'cd src && pnpm lint',
    'ls && pnpm build',
  ])('runs %s with or without a sandbox', (command) => {
    expect(plan(command)).toMatchObject({ sandbox: true, outside: true });
    expect(plan(command).risk).toBeUndefined();
  });

  it.each([
    'node build.mjs',
    'python main.py',
    'pnpm run whatever',
    'for f in *.ts; do wc -l $f; done',
    'node -e "console.log(1)"',
  ])('runs %s in the sandbox only', (command) => {
    expect(plan(command)).toMatchObject({ sandbox: true, outside: false });
  });

  it('commits outside the sandbox, which cannot write the history', () => {
    expect(plan('git add . && git commit -m "Add a page"')).toMatchObject({
      sandbox: false,
      outside: true,
    });
    expect(plan('git merge other')).toMatchObject({ sandbox: false, outside: false });
  });
  it('lets a development server run only as the app of the task', () => {
    expect(plan('pnpm dev').outside).toBe(false);
    expect(plan('pnpm dev', true).outside).toBe(true);
    expect(plan('pnpm run dev:web', true).outside).toBe(true);
    expect(plan('node server.js', true).outside).toBe(false);
  });
  it('names the programs and stays out of other folders', () => {
    expect(plan('ls && pnpm build && node x.js').programs).toEqual(['pnpm', 'node']);
    expect(planCommand({ ...ask('pnpm test'), cwd: resolve('other') }, root)).toMatchObject({
      sandbox: false,
      outside: false,
    });
  });
  it('reads the mark for a second try outside the sandbox', () => {
    const { request, marked } = withoutMark(ask('VIBER_DESKTOP_NO_SANDBOX=1 pnpm test'));
    expect(marked).toBe(true);
    expect(request).toMatchObject({ command: 'pnpm test', summary: 'pnpm test' });
    expect(withoutMark(ask('pnpm test')).marked).toBe(false);
  });
});
