import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  AntigravityAdapter,
  acpItem,
  acpPrompt,
  acpServers,
  agyLimits,
  claudeNotes,
  offloadedImages,
} from '@viber-desktop/adapter-acp';
import {
  ClaudeAdapter,
  claudeArgs,
  claudeContent,
  claudeLimits,
  claudeMcpConfig,
} from '@viber-desktop/adapter-claude';
import { CodexAdapter, codexLimits, codexServers, shellScript } from '@viber-desktop/adapter-codex';
import {
  type AdapterApprovalRequest,
  type AdapterEvent,
  type ApprovalDecision,
  type Launcher,
  locate,
  type McpServerConfig,
  type Obj,
  obj,
  openWindows,
  type ProviderAdapter,
  type ProviderSession,
  type ResolvedInput,
  readForm,
  rpcError,
  type SessionOptions,
} from '@viber-desktop/adapter-sdk';
import { QUOTA_EXHAUSTED } from '@viber-desktop/contracts';
import { decidePermission, permissionKey } from '@viber-desktop/policy';
import { afterEach, describe, expect, it } from 'vitest';
import { describeMcp, mcpServers, saveMcp } from '../src/mcp.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'viber-desktop-tools-'));
  dirs.push(dir);
  return dir;
}
const cwd = process.cwd();
const input = (text: string, imagePaths: string[] = []) => ({
  turnId: 'turn',
  text,
  rawInput: { text },
  planOnly: false,
  imagePaths,
  mentionPaths: [],
});
const servers: McpServerConfig[] = [
  { name: 'db', command: 'node', args: ['db.mjs'], env: { TOKEN: 't' } },
  { name: 'docs', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer x' } },
];

// Plays the CLI side of a turn: `script` sends messages and sees everything Viber Desktop writes.
async function play(
  adapter: (launcher: Launcher) => ProviderAdapter,
  calls: Record<string, (params: Obj) => Obj>,
  script: (cli: {
    emit: (msg: Obj) => Promise<void>;
    written: Obj[];
    session: ProviderSession;
  }) => Promise<void>,
  answer: ApprovalDecision = { decision: 'allow_once', decidedBy: 'user' },
  opts: Partial<SessionOptions> = {},
  message: ResolvedInput = input('go'),
) {
  const events: AdapterEvent[] = [];
  const requests: AdapterApprovalRequest[] = [];
  const written: Obj[] = [];
  const called: Array<{ method: string; params: Obj }> = [];
  let ready: ((emit: (msg: Obj) => Promise<void>) => void) | undefined;
  const started = new Promise<(msg: Obj) => Promise<void>>((resolve) => {
    ready = resolve;
  });
  const launcher: Launcher = (_cmd, _args, _cwd, receive) => ({
    close() {},
    write: (msg) => {
      written.push(msg);
      if (msg.type === 'user') ready?.(receive);
    },
    call: async (method, params) => {
      called.push({ method, params });
      const result = calls[method]?.(params) ?? {};
      if (method === 'turn/start' || method === 'session/prompt') ready?.(receive);
      if (method === 'session/prompt' && !calls[method]) return await new Promise<Obj>(() => {});
      return result;
    },
  });
  const session = await adapter(launcher).start(
    {
      threadId: 't',
      cwd,
      policy: { mode: 'supervised', network: 'on', workspacePath: cwd, readOnly: false },
      systemPromptAppend: 'Inside Viber Desktop',
      mcpServers: [],
      interactive: true,
      env: {},
      ...opts,
    },
    {
      emit: (e) => events.push(e),
      raw() {},
      requestApproval: async (r) => {
        requests.push(r);
        return answer;
      },
    },
  );
  const turn = session.sendTurn(message);
  const emit = await started;
  await script({ emit, written, session });
  await turn;
  return { events, requests, written, called };
}

describe('Claude tools', () => {
  const claude = (launcher: Launcher) => new ClaudeAdapter(launcher);
  const permission = (id: string, tool: string, args: Obj) => ({
    type: 'control_request',
    request_id: id,
    request: { subtype: 'can_use_tool', tool_name: tool, input: args },
  });
  const done = { type: 'result', subtype: 'success', usage: { input_tokens: 1 } };

  it('returns the answers of a question and shows plans, thoughts and MCP calls', async () => {
    const questions = [{ question: 'Which fruit?', options: [{ label: 'Pear' }] }];
    const { events, requests, written } = await play(
      claude,
      {},
      async ({ emit }) => {
        const delta = (d: Obj, parent?: string) =>
          emit({ type: 'stream_event', event: { delta: d }, parent_tool_use_id: parent ?? null });
        await delta({ type: 'thinking_delta', thinking: 'hmm' });
        await delta({ type: 'text_delta', text: 'from a subagent' }, 'task');
        await emit(permission('q', 'AskUserQuestion', { questions }));
        const todos = [
          { content: 'one', status: 'completed' },
          { content: 'two', status: 'in_progress' },
        ];
        await emit({
          type: 'assistant',
          message: {
            content: [
              { type: 'tool_use', id: 'a', name: 'TodoWrite', input: { todos } },
              { type: 'tool_use', id: 'b', name: 'mcp__db__query', input: { sql: 'x' } },
              { type: 'tool_use', id: 'c', name: 'Task', input: { description: 'Look around' } },
            ],
          },
        });
        await emit({
          type: 'user',
          message: {
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'b',
                content: [
                  { type: 'text', text: '3' },
                  {
                    type: 'image',
                    source: { type: 'base64', media_type: 'image/png', data: 'AA==' },
                  },
                ],
              },
            ],
          },
        });
        await emit(done);
      },
      { decision: 'allow_once', decidedBy: 'user', answers: { 'Which fruit?': 'Pear' } },
    );
    expect(requests[0]).toMatchObject({ kind: 'question', input: { questions } });
    const reply = obj(obj(written.find((m) => m.type === 'control_response')?.response).response);
    expect(reply.updatedInput).toEqual({ questions, answers: { 'Which fruit?': 'Pear' } });
    expect(events).toContainEqual({
      type: 'plan',
      steps: [
        { text: 'one', status: 'done' },
        { text: 'two', status: 'in_progress' },
      ],
    });
    const finished = events.flatMap((e) => (e.type === 'itemCompleted' ? [e.body] : []));
    expect(finished).toContainEqual({ type: 'reasoning', text: 'hmm' });
    expect(finished).toContainEqual(
      expect.objectContaining({ type: 'tool_call', server: 'db', tool: 'query', output: '3' }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({ images: [{ data: 'AA==', mimeType: 'image/png' }] }),
    );
    expect(JSON.stringify(events)).not.toContain('from a subagent');
    expect(JSON.stringify(events)).toContain('Look around');
  });

  it('finishes only after a message sent during the turn was read', async () => {
    let rounds = 0;
    await play(claude, {}, async ({ emit, session, written }) => {
      await session.steer?.(input('also this'));
      const uuid = written.at(-1)?.uuid;
      expect(uuid).toBeTruthy();
      await emit({ type: 'command_lifecycle', command_uuid: uuid, state: 'queued' });
      await emit(done);
      rounds++;
      await emit({ type: 'command_lifecycle', command_uuid: uuid, state: 'started' });
      await emit(done);
      rounds++;
    });
    expect(rounds).toBe(2);
  });

  it('leaves no file with tokens behind when the CLI ends before it reports a session', async () => {
    // Other tests write such files at the same time. The token tells this one apart.
    const token = crypto.randomUUID();
    const files = () =>
      readdirSync(tmpdir()).filter((name) => {
        if (!name.startsWith('viber-desktop-mcp-')) return false;
        try {
          return readFileSync(join(tmpdir(), name, 'mcp.json'), 'utf8').includes(token);
        } catch {
          return false;
        }
      });
    let during: string[] = [];
    await play(
      claude,
      {},
      async ({ session }) => {
        during = files();
        await session.interrupt();
      },
      undefined,
      { mcpServers: [{ name: 'db', command: 'node', env: { TOKEN: token } }] },
    );
    expect(during).toHaveLength(1);
    expect(files()).toEqual([]);
  });

  it('keeps web tools, questions and personal MCP servers out of automated roles', () => {
    const policy = { mode: 'supervised', network: 'on', workspacePath: cwd } as const;
    const args = (interactive: boolean, readOnly: boolean) =>
      claudeArgs({ ...policy, readOnly }, '', { interactive });
    const tools = (list: string[]) => list[list.indexOf('--tools') + 1]?.split(',');
    expect(tools(args(true, false))).toEqual(
      expect.arrayContaining(['Bash', 'WebFetch', 'AskUserQuestion', 'Task']),
    );
    // The lead of a team has the chosen members instead of agents of the CLI itself.
    const lead = claudeArgs({ ...policy, readOnly: false }, '', { interactive: true, team: true });
    expect(tools(lead)).toContain('TodoWrite');
    expect(tools(lead)).not.toContain('Task');
    expect(args(true, false)).not.toContain('--strict-mcp-config');
    expect(args(false, true)).toContain('--strict-mcp-config');
    expect(tools(args(false, true))).not.toContain('AskUserQuestion');
    expect(tools(args(true, true))).not.toContain('Bash');
    expect(JSON.parse(claudeMcpConfig(servers)).mcpServers).toMatchObject({
      db: { command: 'node', env: { TOKEN: 't' } },
      docs: { type: 'http', url: 'https://example.com/mcp' },
    });
    const image = join(temp(), 'a.png');
    writeFileSync(image, 'png');
    expect(claudeContent(input('see', [image]))).toMatchObject([
      { type: 'image', source: { media_type: 'image/png' } },
      { type: 'text', text: 'see' },
    ]);
  });
});

describe('skills and saved commands', () => {
  // Answers one question of an adapter that starts the CLI only to ask something.
  const asking = (reply: (msg: Obj, emit: (msg: Obj) => void) => Obj | undefined) => {
    const launched: Array<{ args: string[]; cwd: string }> = [];
    const launcher: Launcher = (_cmd, args, folder, receive) => {
      launched.push({ args, cwd: folder });
      return {
        close() {},
        write: (msg) => void reply(msg, receive),
        call: async (method, params) => reply({ method, params }, receive) ?? {},
      };
    };
    return { launcher, launched };
  };
  it('lists what each provider offers in the folder of the project', async () => {
    const folder = temp();
    const claude = asking((_msg, emit) => {
      const commands = [
        { name: 'greet', description: 'Greets (project)', argumentHint: '[name]' },
        { name: 'model', description: 'Set the AI model' },
        { name: 'compact', description: 'Free up context', argumentHint: '' },
      ];
      emit({ type: 'control_response', response: { response: { commands } } });
      return undefined;
    });
    expect(await new ClaudeAdapter(claude.launcher).listCommands(folder)).toEqual([
      { name: 'greet', description: 'Greets (project)', hint: '[name]' },
      { name: 'compact', description: 'Free up context' },
    ]);
    expect(claude.launched[0]?.cwd).toBe(folder);
    expect(claude.launched[0]?.args).toContain('--settings');

    const skill = { name: 'pdf:pdf', description: 'Long', interface: { shortDescription: 'PDF' } };
    const codex = asking(({ method, params }) =>
      method === 'account/read'
        ? { account: { type: 'chatgpt' } }
        : method === 'skills/list'
          ? {
              data:
                obj(params).cwds === undefined
                  ? []
                  : [{ skills: [skill, { name: 'x', enabled: false }] }],
            }
          : undefined,
    );
    expect(await new CodexAdapter(codex.launcher).listCommands(folder)).toEqual([
      { name: 'pdf:pdf', description: 'PDF' },
    ]);

    const gemini = asking(({ method }, emit) => {
      if (method !== 'session/new') return { protocolVersion: 1 };
      const availableCommands = [{ name: 'greet', description: 'Hi' }, { name: 'usage' }];
      const update = { sessionUpdate: 'available_commands_update', availableCommands };
      setTimeout(() => emit({ method: 'session/update', params: { update } }), 5);
      return { sessionId: 's' };
    });
    expect(await new AntigravityAdapter(gemini.launcher).listCommands(folder)).toEqual([
      { name: 'greet', description: 'Hi' },
    ]);
  });

  it('keeps the context in front of a command and never inside it', async () => {
    const command = { ...input('/greet Ada'), preface: 'notes' };
    const parts = [
      { type: 'text', text: 'notes' },
      { type: 'text', text: '/greet Ada' },
    ];
    expect(claudeContent(command)).toEqual(parts);
    expect(acpPrompt(command)).toEqual(parts);
    const { called } = await play(
      (launcher) => new CodexAdapter(launcher),
      {
        'account/read': () => ({ account: { type: 'chatgpt' } }),
        'skills/list': () => ({ data: [{ skills: [{ name: 'greet', path: 'S.md' }] }] }),
        'thread/start': () => ({ thread: { id: 'thread' } }),
        'turn/start': () => ({ turn: { id: 'turn-1' } }),
      },
      async ({ emit }) =>
        emit({ method: 'turn/completed', params: { turn: { status: 'completed' } } }),
      undefined,
      {},
      command,
    );
    const { params } = called.find((c) => c.method === 'turn/start') ?? { params: {} };
    expect(params.input).toMatchObject([
      { type: 'text', text: 'notes' },
      { type: 'text', text: '$greet Ada' },
      { type: 'skill', name: 'greet', path: 'S.md' },
    ]);
  });

  it('gives notes written for Claude to Gemini when it has none of its own', () => {
    const folder = temp();
    expect(claudeNotes(folder)).toBe('');
    writeFileSync(join(folder, 'CLAUDE.md'), 'Use pnpm.');
    expect(claudeNotes(folder)).toContain('Use pnpm.');
    writeFileSync(join(folder, 'AGENTS.md'), 'Use pnpm.');
    expect(claudeNotes(folder)).toBe('');
  });
});

describe('Codex tools', () => {
  const calls = {
    'account/read': () => ({ account: { type: 'chatgpt' } }),
    'thread/start': () => ({ thread: { id: 'thread' } }),
    'turn/start': () => ({ turn: { id: 'turn-1' } }),
  };
  it('steers the running turn, asks questions and remembers nothing on the CLI side', async () => {
    const question = { id: 'q1', question: 'Which fruit?', header: 'Fruit', options: [] };
    const { events, requests, written, called } = await play(
      (launcher) => new CodexAdapter(launcher),
      calls,
      async ({ emit, session }) => {
        await emit({ method: 'turn/started', params: { turn: { id: 'turn-1' } } });
        await session.steer?.(input('faster'));
        await emit({
          id: 1,
          method: 'item/tool/requestUserInput',
          params: { questions: [question] },
        });
        const change = { type: 'fileChange', id: 'f', changes: [{ path: 'a.txt', kind: {} }] };
        await emit({ method: 'item/started', params: { item: change } });
        await emit({ id: 2, method: 'item/fileChange/requestApproval', params: { itemId: 'f' } });
        const shot = {
          type: 'mcpToolCall',
          id: 'm',
          server: 'db',
          tool: 'draw',
          arguments: {},
          result: { content: [{ type: 'image', data: 'AA==', mimeType: 'image/png' }] },
        };
        await emit({ method: 'item/completed', params: { item: shot } });
        const meta = { codex_approval_kind: 'mcp_tool_call' };
        const message = 'Allow the db MCP server to run tool "query"?';
        const elicit = { serverName: 'db', message, _meta: meta };
        await emit({ id: 3, method: 'mcpServer/elicitation/request', params: elicit });
        const link = { serverName: 'db', mode: 'url', message: 'Sign in', url: 'https://a.b' };
        await emit({ id: 4, method: 'mcpServer/elicitation/request', params: link });
        const requestedSchema = { properties: { size: { title: 'Which fruit?', type: 'string' } } };
        const form = { serverName: 'db', mode: 'form', message: 'Order', requestedSchema };
        await emit({ id: 6, method: 'mcpServer/elicitation/request', params: form });
        const secret = { ...question, isSecret: true };
        await emit({
          id: 7,
          method: 'item/tool/requestUserInput',
          params: { questions: [secret] },
        });
        await emit({ id: 5, method: 'unknown/thing', params: {} });
        const plan = [{ step: 'one', status: 'inProgress' }];
        await emit({ method: 'turn/plan/updated', params: { plan } });
        await emit({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
      },
      { decision: 'allow_session', decidedBy: 'user', answers: { 'Which fruit?': 'Pear' } },
      { mcpServers: servers },
    );
    expect(called.find((c) => c.method === 'turn/steer')?.params).toMatchObject({
      threadId: 'thread',
      expectedTurnId: 'turn-1',
    });
    expect(called.find((c) => c.method === 'thread/start')?.params.config).toMatchObject({
      web_search: 'live',
      'tools.update_plan.enabled': true,
      mcp_servers: codexServers(servers),
    });
    const { config } = called.find((c) => c.method === 'thread/start')?.params ?? {};
    expect(config).not.toHaveProperty(['agents.enabled']);
    const reply = (id: number) => written.find((m) => m.id === id);
    expect(reply(1)?.result).toEqual({ answers: { q1: { answers: ['Pear'] } } });
    expect(reply(2)?.result).toEqual({ decision: 'accept' });
    expect(reply(3)?.result).toEqual({ action: 'accept', content: {} });
    expect(reply(4)?.result).toEqual({ action: 'decline', content: null });
    expect(reply(5)?.error).toBeTruthy();
    expect(reply(6)?.result).toEqual({ action: 'accept', content: { size: 'Pear' } });
    expect(reply(7)?.result).toEqual({ answers: {} });
    expect(requests.map((r) => r.kind)).toEqual(['question', 'file_write', 'mcp_tool', 'question']);
    // The permission rules match on this name.
    expect(requests[2]?.tool).toBe('mcp__db__query');
    expect(requests[1]?.paths).toEqual(['a.txt']);
    expect(events).toContainEqual({
      type: 'plan',
      steps: [{ text: 'one', status: 'in_progress' }],
    });
  });
});

describe('questions as forms', () => {
  const choice = (...names: string[]) => names.map((title, i) => ({ const: String(i + 1), title }));
  it('turns a form into questions and the answers back into its content', () => {
    const form = readForm({
      required: ['name'],
      properties: {
        q1: { type: 'array', title: 'Fruits?', items: { anyOf: choice('Apple', 'Pear', 'Fig') } },
        q1_other: { type: 'string', title: 'Other' },
        q2: { type: 'string', title: 'Size?', oneOf: choice('Small', 'Small, blue') },
        q2_other: { type: 'string', title: 'Other' },
        name: { type: 'string', description: 'Your name' },
        count: { type: 'integer' },
        color: { type: 'string', enum: ['r', 'g'], enumNames: ['Red', 'Green'] },
        fast: { type: 'boolean', title: 'Fast?' },
      },
    });
    expect(form.questions.map((q) => [q.question, q.multiSelect, q.optional])).toEqual([
      ['Fruits?', true, false],
      ['Size?', false, false],
      ['Your name', false, false],
      ['count', false, true],
      ['color', false, true],
      ['Fast?', false, true],
    ]);
    const answers = {
      'Fruits?': 'Fig, Apple, kiwi',
      'Size?': 'Small, blue',
      'Your name': 'Ada',
      count: '3',
      color: 'Green',
      'Fast?': 'Hayır',
    };
    expect(form.content(answers)).toEqual({
      q1: ['3', '1'],
      q1_other: 'kiwi',
      q2: '2',
      name: 'Ada',
      count: 3,
      color: 'g',
      fast: false,
    });
    expect(form.content({ 'Size?': 'none of them' })).toEqual({ q2_other: 'none of them' });
    expect(readForm(undefined).questions).toEqual([]);
  });

  it.each([true, false])('asks for Antigravity when someone waits (%s)', async (interactive) => {
    const { events, requests, written, called } = await play(
      (launcher) => new AntigravityAdapter(launcher),
      {
        initialize: () => ({ protocolVersion: 1 }),
        'session/new': () => ({
          sessionId: 's',
          configOptions: [
            { id: 'model', category: 'model', options: [{ value: 'gemini-x', name: 'Gemini X' }] },
          ],
        }),
      },
      async ({ emit, session }) => {
        const update = (value: object) =>
          emit({ method: 'session/update', params: { sessionId: 's', update: value } });
        await update({ sessionUpdate: 'tool_call', toolCallId: 'a', name: 'ask_question' });
        const requestedSchema = { properties: { q1: { title: 'Size?', oneOf: choice('S', 'L') } } };
        const params = { sessionId: 's', mode: 'form', message: 'one', requestedSchema };
        await emit({ id: 9, method: 'elicitation/create', params });
        const steps = [
          { title: 'one', status: 'done' },
          { title: 'two', status: 'in_progress' },
        ];
        const call = { toolCallId: 'b', name: 'update_steps', rawInput: { steps } };
        await update({ sessionUpdate: 'tool_call', ...call });
        const Path = join(
          homedir(),
          '.gemini/antigravity-cli/mcp/viber_desktop_app/start_app.json',
        );
        const lookup = { toolCallId: 'c', name: 'read_file', kind: 'read', rawInput: { Path } };
        await update({ sessionUpdate: 'tool_call', ...lookup });
        await update({ sessionUpdate: 'tool_call_update', toolCallId: 'c', status: 'completed' });
        await session.interrupt();
      },
      { decision: 'allow_once', decidedBy: 'user', answers: { 'Size?': 'L' } },
      { interactive },
    );
    const init = called.find((c) => c.method === 'initialize')?.params.clientCapabilities;
    expect(Boolean((init as { elicitation?: object }).elicitation)).toBe(interactive);
    expect(requests).toHaveLength(interactive ? 1 : 0);
    expect(written.at(-1)?.result).toEqual(
      interactive ? { action: 'accept', content: { q1: '2' } } : { action: 'decline' },
    );
    expect(events.filter((e) => e.type === 'plan')).toEqual([
      {
        type: 'plan',
        steps: [
          { text: 'one', status: 'done' },
          { text: 'two', status: 'in_progress' },
        ],
      },
    ]);
    // The CLI looks up its own tool descriptions first. Those lookups are not shown.
    expect(events.some((e) => e.type === 'itemStarted' || e.type === 'itemCompleted')).toBe(false);
  });
});

it('shows the command Codex runs instead of the shell call around it', () => {
  const ps = '"C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe"';
  expect(shellScript(`${ps} -Command 'node --version && echo "a" > b.txt'`)).toBe(
    'node --version && echo "a" > b.txt',
  );
  expect(shellScript(`${ps} -NoProfile -Command "echo \\"\\$x\\" C:\\\\a"'"'`)).toBe(
    'echo "$x" C:\\a"',
  );
  expect(shellScript(`"C:\\\\Windows\\\\system32\\\\cmd.exe" /c 'npm test'`)).toBe('npm test');
  expect(shellScript("/bin/bash -lc 'rm -rf build'")).toBe('rm -rf build');
  expect(shellScript('bash -lc ls')).toBe('ls');
  // Nothing may be hidden: a call with other options or an open quote is shown whole.
  for (const whole of [
    `${ps} -ExecutionPolicy Bypass -Command 'npm test'`,
    `${ps} -File setup.ps1`,
    'cmd.exe /k /c dir',
    "bash -c 'npm test' extra",
    "bash -c 'npm test",
    'node -c "x.js"',
    'npm test',
    '',
  ])
    expect(shellScript(whole)).toBe(whole);
});

it('recognizes an empty quota and passes no other error text on', () => {
  const error = { code: 8, message: 'RESOURCE_EXHAUSTED: Weekly quota reached for a@b.c' };
  expect(rpcError('agy', error)).toBe(QUOTA_EXHAUSTED);
  expect(rpcError('agy', { code: -32603, message: 'secret' })).toBe('agy RPC -32603');
  expect(rpcError('agy', {})).toBe('agy RPC error');
});

describe('the reason of a refusal', () => {
  const no: ApprovalDecision = { decision: 'deny', decidedBy: 'user', feedback: 'Use pnpm' };
  const note = 'This step was refused: npm i\nInstead: Use pnpm';
  const refuse = async (decision: ApprovalDecision) => {
    const { called, written } = await play(
      (launcher) => new CodexAdapter(launcher),
      {
        'account/read': () => ({ account: { type: 'chatgpt' } }),
        'thread/start': () => ({ thread: { id: 's' } }),
      },
      async ({ emit }) => {
        await emit({ method: 'turn/started', params: { turn: { id: 'turn-1' } } });
        const method = 'item/commandExecution/requestApproval';
        await emit({ id: 1, method, params: { command: "bash -lc 'npm i'" } });
        await emit({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
      },
      decision,
      { team: true },
    );
    expect(written.find((m) => m.id === 1)?.result).toEqual({ decision: 'decline' });
    const config = called.find((c) => c.method === 'thread/start')?.params.config;
    expect(config).toMatchObject({ 'agents.enabled': false });
    return called.filter((c) => c.method === 'turn/steer').map((c) => c.params);
  };
  it('reaches Codex in the running turn', async () => {
    const text = [{ type: 'text', text: note }];
    expect(await refuse(no)).toEqual([{ threadId: 's', expectedTurnId: 'turn-1', input: text }]);
    expect(await refuse({ decision: 'deny', decidedBy: 'user' })).toEqual([]);
    expect(await refuse({ ...no, decidedBy: 'mode' })).toEqual([]);
  });
  it('reaches Antigravity as the next prompt of the same turn', async () => {
    let asked: (() => void) | undefined;
    const answered = new Promise<void>((done) => {
      asked = done;
    });
    let prompts = 0;
    const options = [
      { kind: 'allow_once', optionId: 'yes' },
      { kind: 'reject_once', optionId: 'no' },
    ];
    const { called, written } = await play(
      (launcher) => new AntigravityAdapter(launcher),
      {
        initialize: () => ({ protocolVersion: 1 }),
        'session/new': () => ({ sessionId: 's' }),
        // The first prompt ends after the refusal, the second one right away.
        'session/prompt': () =>
          (prompts++
            ? { stopReason: 'end_turn' }
            : answered.then(() => ({ stopReason: 'end_turn' }))) as Obj,
      },
      async ({ emit }) => {
        const toolCall = { name: 'run_command', rawInput: { CommandLine: 'npm i' } };
        const params = { sessionId: 's', toolCall, options };
        await emit({ id: 1, method: 'session/request_permission', params });
        asked?.();
      },
      no,
    );
    expect(written.at(-1)?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'no' } });
    const sent = called.filter((c) => c.method === 'session/prompt').map((c) => c.params.prompt);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual([{ type: 'text', text: note }]);
  });
});

describe('Antigravity tools', () => {
  it('reads commands, MCP calls and edits from the raw input', () => {
    const run = {
      name: 'run_command',
      kind: 'execute',
      title: 'label only',
      rawInput: { CommandLine: 'node --version' },
      rawOutput: { output: 'Command exited with code 3.\n\nbad' },
    };
    expect(acpItem(run, cwd)).toEqual({
      type: 'command',
      command: 'node --version',
      cwd,
      output: 'bad',
      exitCode: 3,
    });
    const mcp = { ServerName: 'db', ToolName: 'query', Arguments: { sql: 'x' } };
    expect(acpItem({ kind: 'execute', rawInput: mcp, rawOutput: '3' }, cwd)).toMatchObject({
      type: 'tool_call',
      server: 'db',
      tool: 'query',
      output: '3',
    });
    const edit = { kind: 'edit', locations: [{ path: '/C:/work/a.txt' }] };
    expect(acpItem(edit, cwd)).toEqual({
      type: 'file_change',
      changes: [{ path: 'C:/work/a.txt', kind: 'modify' }],
    });
    // Only pictures that the CLI itself stored are read, never a path a tool made up.
    const home = temp();
    const folder = join(home, '.gemini', 'antigravity-cli', 'brain', 'a');
    mkdirSync(folder, { recursive: true });
    for (const file of [join(folder, 'media_0.png'), join(folder, 'x.txt'), join(home, 'out.png')])
      writeFileSync(file, 'x');
    const named = [join(folder, 'media_0.png'), join(folder, 'x.txt'), join(home, 'out.png')]
      .map((file) => `[Resource offloaded to ${pathToFileURL(file)}]`)
      .join('\n');
    expect(offloadedImages(named, home)).toEqual([{ data: 'eA==', mimeType: 'image/png' }]);
    expect(acpServers(servers)).toMatchObject([
      { name: 'db', env: [{ name: 'TOKEN', value: 't' }] },
      { type: 'http', name: 'docs' },
    ]);
  });

  it('shows the exact command for approval and answers once even for a session choice', async () => {
    const { requests, written, called } = await play(
      (launcher) => new AntigravityAdapter(launcher),
      {
        initialize: () => ({ protocolVersion: 1 }),
        'session/new': () => ({
          sessionId: 's',
          configOptions: [
            { id: 'model', category: 'model', options: [{ value: 'gemini-x', name: 'Gemini X' }] },
            { id: 'thought_level', options: [{ value: 'low' }, { value: 'high' }] },
            { id: 'mode', options: [{ value: 'default' }, { value: 'plan' }] },
          ],
        }),
      },
      async ({ emit, session }) => {
        const options = [
          { optionId: 'yes', kind: 'allow_once' },
          { optionId: 'no', kind: 'reject_once' },
        ];
        const toolCall = { title: 'harmless', rawInput: { CommandLine: 'rm -rf build' } };
        const params = { sessionId: 's', toolCall, options };
        await emit({ id: 9, method: 'session/request_permission', params });
        await session.interrupt();
      },
      { decision: 'allow_session', decidedBy: 'user' },
      { model: 'gemini-x-high', reasoningEffort: 'low' },
    );
    expect(requests[0]).toMatchObject({ kind: 'command', command: 'rm -rf build', cwd });
    expect(written.at(-1)?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'yes' } });
    const set = called.filter((c) => c.method === 'session/set_config_option');
    expect(set.map((c) => [c.params.configId, c.params.value])).toEqual([
      ['model', 'gemini-x'],
      ['thought_level', 'low'],
      ['mode', 'default'],
    ]);
  });
});

describe('shared MCP servers', () => {
  it('merges user and project servers, expands variables and hides secret values', () => {
    const home = temp(),
      root = temp();
    saveMcp(home, 'db', { command: 'node', args: ['db.mjs'], env: { TOKEN: '${DB_TOKEN}' } });
    saveMcp(home, 'off', { command: 'node', disabled: true });
    mkdirSync(join(root, '.viber-desktop'));
    const docs = { url: 'https://${HOST:-example.com}/mcp', headers: { Authorization: 'k' } };
    writeFileSync(
      join(root, '.viber-desktop/mcp.json'),
      JSON.stringify({ servers: { docs: { ...docs, url: 'https://example.com/mcp' } } }),
    );
    expect(mcpServers(home, root, { DB_TOKEN: 'secret' })).toEqual([
      { name: 'db', command: 'node', args: ['db.mjs'], env: { TOKEN: 'secret' } },
      { name: 'docs', url: 'https://example.com/mcp', headers: { Authorization: 'k' } },
    ]);
    const shown = describeMcp(home, root);
    expect(shown.map((s) => [s.name, s.source, s.enabled])).toEqual([
      ['viber_desktop_browser', 'builtin', true],
      ['db', 'user', true],
      ['off', 'user', false],
      ['docs', 'project', true],
    ]);
    expect(JSON.stringify(shown)).not.toContain('DB_TOKEN');
    saveMcp(home, 'off', null);
    expect(
      Object.keys(JSON.parse(readFileSync(join(home, 'mcp.json'), 'utf8')).mcpServers),
    ).toEqual(['db']);
    writeFileSync(join(root, '.mcp.json'), '{');
    expect(() => mcpServers(home, root)).toThrow('Invalid MCP configuration');
  });
  it('remembers one host or one tool, never a question', () => {
    const base = { summary: 's', options: ['allow_once' as const], providerRef: 1 };
    const page = (url: string) =>
      permissionKey({ ...base, kind: 'network', tool: 'WebFetch', input: { url } });
    expect(page('https://a.example/1')).toBe(page('https://a.example/2'));
    expect(page('https://a.example/1')).not.toBe(page('https://b.example/1'));
    expect(page('not a url')).toBeUndefined();
    const question = { ...base, kind: 'question' as const, tool: 'AskUserQuestion' };
    expect(permissionKey(question)).toBeUndefined();
    expect(decidePermission(question, 'read_only', 'off', cwd, undefined, true)).toBe('ask');
  });
});

it.runIf(process.platform === 'win32')('finds a CLI in its known folder when PATH lacks it', () => {
  const base = temp();
  mkdirSync(join(base, 'tool', 'v1'), { recursive: true });
  writeFileSync(join(base, 'tool', 'v1', 'codex.exe'), '');
  const adapter = new CodexAdapter();
  Object.assign(adapter, { desktop: { directories: ['%BASE%/tool/*'] } });
  adapter.register();
  expect(locate('codex', { PATH: '', BASE: base })).toBe(join(base, 'tool', 'v1', 'codex.exe'));
  expect(locate('unknown-tool', { PATH: '', BASE: base })).toBe('unknown-tool');
});

it('reads the usage windows of every provider and drops windows that were reset', () => {
  const resetsAt = 1798425600;
  const five = { minutes: 300, usedPercent: 50, resetsAt: resetsAt * 1000 };
  const unifiedWindows = {
    five_hour: { utilization: 0.5, resetsAt },
    seven_day_opus: { utilization: 1, resetsAt },
    seven_day: { utilization: 'x' },
  };
  expect(claudeLimits({ unifiedWindows })).toEqual([five]);
  expect(claudeLimits(undefined)).toEqual([]);
  const primary = { usedPercent: 50, windowDurationMins: 300, resetsAt };
  const secondary = { usedPercent: 140, windowDurationMins: null, resetsAt: null };
  expect(codexLimits({ rateLimits: { primary, secondary } })).toEqual([five, { usedPercent: 100 }]);
  expect(codexLimits({ rateLimits: { primary: null } })).toEqual([]);
  const lines = [
    'Gemini Models\tWeekly Limit Remaining\t84%\t2027-01-03T21:37:25Z\r',
    'Claude Models\tWeekly Limit Remaining\t10%\t2027-01-03T21:37:25Z',
    'Update available',
  ];
  expect(agyLimits(lines.join('\n'))).toEqual([
    { minutes: 10080, usedPercent: 16, resetsAt: Date.parse('2027-01-03T21:37:25Z') },
  ]);
  expect(openWindows([five, { usedPercent: 1 }], five.resetsAt)).toEqual([{ usedPercent: 1 }]);
});
