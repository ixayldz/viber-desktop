import { join, resolve } from 'node:path';
import type { PolicyRule } from '@viber-desktop/contracts';
import { describe, expect, it } from 'vitest';
import {
  browserRequest,
  commandGuard,
  decidePermission,
  evaluateRules,
  suggestRules,
} from '../src/index.js';

const root = resolve('work', 'task');
const rule = (match: string, decision: PolicyRule['decision'] = 'allow', kind = 'command') => ({
  id: `${decision} ${match}`,
  kind,
  match,
  decision,
});
const request = (command: string, cwd = root) => ({
  kind: 'command' as const,
  summary: command,
  command,
  cwd,
  options: ['allow_once' as const],
  providerRef: null,
});
const decide = (command: string, rules: PolicyRule[] = [], cwd = root) =>
  evaluateRules(request(command, cwd), rules, root).decision;

describe('command rules', () => {
  const tests = [rule('glob:pnpm test *'), rule('exact:node build.mjs')];
  it.each([
    'pnpm test',
    'pnpm test src/a.test.ts --run',
    'pnpm test 2>&1 | tail -20',
    'pnpm test > /dev/null',
    'cd packages/core && pnpm test && git status',
    'node build.mjs; pnpm test "a | b"',
  ])('allows %s', (command) => expect(decide(command, tests)).toBe('allow'));

  it.each([
    'pnpm tests',
    'pnpm test && node other.mjs',
    'pnpm test & node other.mjs',
    'pnpm test $(node other.mjs)',
    'pnpm test `node other.mjs`',
    'pnpm test "$(node other.mjs)"',
    'pnpm test (node other.mjs)',
    'pnpm test <(node other.mjs)',
    'pnpm test > important.txt',
    'pnpm test 2> important.txt',
    'pnpm test\nnode other.mjs',
    'pnpm test %COMSPEC%',
    // cmd does not treat single quotes as quotes.
    "pnpm test 'a & node other.mjs'",
    'pnpm test "a\\" ; node other.mjs "',
    'pnpm test "a""b"',
    'pnpm test "open',
    'cd .. && pnpm test',
    'cd /tmp && pnpm test',
    'NODE_OPTIONS=--require=./x.js pnpm test',
    'node build.mjs --publish',
    '',
    '&& pnpm test',
  ])('asks about %j', (command) => expect(decide(command, tests)).toBeUndefined());

  it('does not apply outside the task', () => {
    expect(decide('pnpm test', tests, resolve('elsewhere'))).toBeUndefined();
  });

  it('puts deny before ask and ask before allow, in every part of the command', () => {
    const rules = [
      rule('glob:git *'),
      rule('glob:git push *', 'ask'),
      rule('regex:psql .*prod', 'deny'),
    ];
    expect(decide('git add .', rules)).toBe('allow');
    expect(decide('git add . && git push', rules)).toBe('ask');
    expect(decide('git push; psql -h PROD', rules)).toBe('deny');
    expect(decide('echo $(psql -h prod)', rules)).toBe('deny');
  });

  it('allows a longer command only when exactly this one was approved', () => {
    const command = 'node -e "f(1)" > out.txt';
    expect(decide(command, [rule(`exact:${command}`)])).toBe('allow');
    expect(decide(`${command} && x`, [rule(`exact:${command}`)])).toBeUndefined();
  });
});

describe('commands that only read', () => {
  it.each([
    'ls -la src',
    'cat a.txt | grep -n foo | head -5',
    'rg "a|b" src',
    'sed -n "10,40p" src/a.ts',
    'find . -name "*.ts" -type f',
    'git log --oneline -5 && git diff HEAD~1 --stat',
    'git branch --show-current',
    'Get-ChildItem -Recurse src | Select-Object -First 5',
    'Get-Content src/a.ts -TotalCount 20',
    'node --version',
    'sort a.txt | uniq -c',
  ])('allows %s', (command) => expect(decide(command)).toBe('allow'));
  it.each([
    'cat ../other/a.txt',
    'cat ~/notes.txt',
    'cat .env',
    'cat src/.env.local',
    'Get-Content env:PATH_X',
    'Get-ChildItem HKCU:\\Software',
    'find . -name "*.ts" -delete',
    'find . -exec rm x +',
    'rg --pre ./run.sh foo',
    'sort -o a.txt b.txt',
    'uniq a.txt b.txt',
    'sed -i "s/a/b/" a.txt',
    'sed -n "1w out.txt" a.txt',
    'git diff --output=x.patch',
    'git -c core.pager=x log',
    'git branch -D main',
    'git grep -Ox foo',
    'grep --file=/etc/passwd a',
    'cat //server/share/a',
    './ls',
    'node a.js --version',
  ])('asks about %s', (command) => expect(decide(command)).toBeUndefined());
  it('reads absolute paths inside the task', () => {
    expect(decide(`cat "${join(root, 'a.txt')}"`)).toBe('allow');
    if (process.platform !== 'win32') return;
    const bash = root.replace(/^([A-Z]):/i, '/$1').replaceAll('\\', '/');
    expect(decide(`cat ${bash}/a.txt`)).toBe('allow');
    expect(decide(`cd ${bash}/src && ls`)).toBe('allow');
    expect(decide(`cat ${bash}x/a.txt`)).toBeUndefined();
  });
});

describe('small file work', () => {
  const edits = (command: string) => evaluateRules(request(command), [], root, true).decision;
  it.each([
    'mkdir -p src/a',
    'touch a.txt && git status',
    'mv a.txt src/b.txt',
    'cp -r a b',
    'rm -f a.txt',
  ])('allows %s where edits are accepted', (command) => {
    expect(edits(command)).toBe('allow');
    expect(decide(command)).toBeUndefined();
  });
  it.each([
    'rm -rf src',
    'rm *.ts',
    'rm ../a.txt',
    'rm .',
    'mkdir',
    'cp a.txt .git/hooks/pre-commit',
    'mv a.json .claude/settings.json',
    'touch .viber-desktop/policy.jsonc',
    'cp .env a.txt',
    'cp a.txt ~/a.txt',
    'cp -t /tmp a.txt',
    'mkdir a && node x.mjs',
  ])('asks about %s', (command) => expect(edits(command)).toBeUndefined());
});

describe('what "always allow" saves', () => {
  const matches = (command: string) => suggestRules(request(command), root).map((r) => r.match);
  it.each([
    ['pnpm test src/a.test.ts', ['glob:pnpm test *']],
    ['cd web && pnpm run build:web --mode x 2>&1 | tail -5', ['glob:pnpm run build:web *']],
    ['pnpm lint && pnpm test', ['glob:pnpm lint *', 'glob:pnpm test *']],
    ['pnpm exec vitest run', ['glob:pnpm exec vitest *']],
    ['python -m pytest -q', ['glob:python -m pytest *']],
    // Anything that can run other programs is remembered word for word.
    ['pnpm install left-pad', ['exact:pnpm install left-pad']],
    ['pnpm exec rimraf dist', ['exact:pnpm exec rimraf dist']],
    ['npx cowsay hi', ['exact:npx cowsay hi']],
    ['node scripts/a.mjs --x', ['exact:node scripts/a.mjs --x']],
    ['git push origin topic', ['exact:git push origin topic']],
    ['python -c "print(1)"', ['exact:python -c "print(1)"']],
    ['git commit -m "a"', ['glob:git commit *']],
    ['echo $(date)', []],
    ['ls', []],
  ])('for %s', (command, expected) => {
    expect(matches(command)).toEqual(expected);
    // The saved rules must really cover the command they were made for.
    const rules = expected.map((match) => rule(match));
    if (rules.length) expect(decide(command, rules)).toBe('allow');
  });
  it('covers web pages by host and MCP tools by name', () => {
    const base = { summary: 's', options: ['allow_once' as const], providerRef: null };
    const page = {
      ...base,
      kind: 'network' as const,
      tool: 'WebFetch',
      input: { url: 'https://nodejs.org/en' },
    };
    const tool = { ...base, kind: 'mcp_tool' as const, tool: 'mcp__db__query' };
    for (const req of [page, tool]) {
      const [saved] = suggestRules(req, root);
      const rules = [{ id: 'a', decision: 'allow' as const, ...saved }] as PolicyRule[];
      expect(evaluateRules(req, rules, root).decision).toBe('allow');
      const other = { ...req, tool: 'mcp__db__drop', input: { url: 'https://nodejs.org.evil.io' } };
      expect(evaluateRules(other, rules, root).decision).toBeUndefined();
    }
  });
});

describe('file rules', () => {
  const file = (kind: 'file_read' | 'file_write', ...paths: string[]) => ({
    kind,
    summary: 's',
    paths,
    options: ['allow_once' as const],
    providerRef: null,
  });
  it('matches paths inside the task and needs every path to be allowed', () => {
    const rules = [
      rule('glob:docs/**', 'allow', 'file_write'),
      rule('glob:**/.env*', 'ask', 'file_read|file_write'),
    ];
    const of = (...paths: string[]) => evaluateRules(file('file_write', ...paths), rules, root);
    expect(of('docs/a/b.md').decision).toBe('allow');
    expect(of(join(root, 'docs', 'a.md')).decision).toBe('allow');
    expect(of('docs/a.md', 'src/a.ts').decision).toBeUndefined();
    expect(of('docs/../src/a.ts').decision).toBeUndefined();
    expect(of('docs/.env.local').decision).toBe('ask');
    expect(of('.env').decision).toBe('ask');
  });
  it('never lets a rule reach the protected files or leave the task', () => {
    const judge = (path: string) =>
      decidePermission(file('file_write', path), 'supervised', 'off', root, 'allow', true);
    expect(judge('src/a.ts')).toBe('allow');
    expect(judge('.viber-desktop/policy.jsonc')).toBe('deny');
    expect(judge('../other/a.ts')).toBe('ask');
    const read = (path: string) =>
      decidePermission(file('file_read', path), 'supervised', 'off', root, 'allow', true);
    for (const path of [
      '.codex/auth.json',
      '.claude/.credentials.json',
      '.ssh/id_ed25519',
      '.netrc',
    ])
      expect(read(path), path).toBe('deny');
    expect(read('.git-credentials/x')).toBe('deny');
    expect(read('src/auth.json')).toBe('allow');
    expect(judge('.git/hooks/pre-commit')).toBe('ask');
    expect(commandGuard('echo x > ~/.viber-desktop/policy.jsonc')?.id).toBe('builtin-secrets-read');
    expect(decidePermission(request('pnpm test'), 'read_only', 'off', root, 'allow', true)).toBe(
      'deny',
    );
  });
});

describe('built-in browser', () => {
  const call = (name: string, input: unknown = {}, server = 'viber_desktop_browser') =>
    browserRequest({
      kind: 'mcp_tool',
      summary: name,
      tool: `mcp__${server}__browser_${name}`,
      input,
      options: ['allow_once'],
      providerRef: null,
    });
  const verdict = (request: ReturnType<typeof call>, rules: PolicyRule[] = []) =>
    decidePermission(
      request,
      'supervised',
      'on',
      root,
      evaluateRules(request, rules, root).decision,
      false,
    );
  it.each([
    ['navigate', { url: 'http://localhost:5173/a' }],
    ['navigate', { url: 'http://127.0.0.1:80' }],
    ['snapshot', {}],
    ['take_screenshot', { fullPage: true }],
    ['tabs', { action: 'list' }],
  ])('lets %s look at a local page', (name, input) =>
    expect(verdict(call(name, input))).toBe('allow'),
  );
  it.each([
    ['navigate', { url: 'http://localhost.example.com' }],
    ['navigate', { url: 'http://localhost@example.com' }],
    ['navigate', { url: 'file:///C:/Users/a' }],
    ['navigate', {}],
    ['take_screenshot', { filename: 'a.png' }],
    ['tabs', { action: 'new', url: 'https://example.com' }],
    ['click', { target: 'e1' }],
    ['evaluate', { function: '() => 1' }],
  ])('asks before %s %j', (name, input) => expect(verdict(call(name, input))).toBe('ask'));
  it('treats another site as network access and never runs code outside the page', () => {
    const page = call('navigate', { url: 'https://example.com/a' });
    expect(page).toMatchObject({ kind: 'network', summary: 'https://example.com/a' });
    expect(suggestRules(page, root)).toEqual([{ kind: 'network', match: 'exact:example.com' }]);
    expect(decidePermission(page, 'supervised', 'off', root, undefined, false)).toBe('deny');
    const code = call('run_code_unsafe', { code: '1' });
    expect(verdict(code, [rule('glob:mcp__*', 'allow', 'mcp_tool')])).toBe('deny');
    expect(verdict(call('snapshot', {}, 'other'))).toBe('ask');
    expect(verdict(call('snapshot'), [rule('glob:mcp__*', 'ask', 'mcp_tool')])).toBe('ask');
  });
});
