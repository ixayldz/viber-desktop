import { AntigravityAdapter } from '@viber-desktop/adapter-acp';
import { ClaudeAdapter } from '@viber-desktop/adapter-claude';
import { CodexAdapter, remainingQuota } from '@viber-desktop/adapter-codex';
import {
  type AdapterEvent,
  type Launcher,
  nativeEnv,
  type Obj,
  type SessionOptions,
} from '@viber-desktop/adapter-sdk';
import { decidePermission } from '@viber-desktop/policy';
import { evaluate, retryFeedback, reviewFindings } from '@viber-desktop/verify';
import { describe, expect, it } from 'vitest';

const opts: SessionOptions = {
  threadId: 'thread',
  cwd: process.cwd(),
  policy: { mode: 'supervised', readOnly: false, workspacePath: process.cwd(), network: 'off' },
  systemPromptAppend: '',
  mcpServers: [],
  env: {},
};
const input = {
  turnId: 'turn',
  text: 'test',
  rawInput: { text: 'test' },
  planOnly: false,
  imagePaths: [],
  mentionPaths: [],
};
describe('native transports', () => {
  it('uses only the official local sign-in commands', () => {
    expect(
      [new CodexAdapter(), new ClaudeAdapter(), new AntigravityAdapter()].map((a) => a.login),
    ).toEqual([
      ['codex', 'login'],
      ['claude', 'auth', 'login'],
      ['agy', 'acp', '--login'],
    ]);
  });
  it('lists Gemini models and applies the requested ACP config before sending text', async () => {
    const history: string[] = [];
    const launch: Launcher = () => ({
      write() {},
      close() {},
      async call(method, params) {
        history.push(method);
        if (method === 'initialize')
          return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
        if (method === 'session/new' || method === 'session/load')
          return {
            sessionId: 's',
            configOptions: [
              {
                id: 'engine',
                category: 'model',
                options: [
                  { value: 'gemini-a', name: 'A' },
                  { value: 'gemini-b', name: 'B' },
                  { value: 'other', name: 'Other' },
                ],
              },
            ],
          };
        if (method === 'session/set_config_option')
          expect(params).toEqual({ sessionId: 's', configId: 'engine', value: 'gemini-b' });
        return { stopReason: 'end_turn' };
      },
    });
    const a = new AntigravityAdapter(launch);
    expect((await a.listModels()).map((m) => m.id)).toEqual(['gemini-a', 'gemini-b']);
    const sink = {
      emit: () => {},
      raw: () => {},
      requestApproval: async () => ({ decision: 'deny' as const, decidedBy: 'user' as const }),
    };
    const session = await a.start({ ...opts, model: 'gemini-b' }, sink);
    await session.sendTurn(input);
    expect(history.slice(-2)).toEqual(['session/set_config_option', 'session/prompt']);
    const resumed = await a.resume('s', { ...opts, model: 'gemini-b' }, sink);
    await resumed.sendTurn(input);
    expect(history.slice(-3)).toEqual([
      'session/load',
      'session/set_config_option',
      'session/prompt',
    ]);
    const invalid = await a.start({ ...opts, model: 'unavailable' }, sink);
    await invalid.sendTurn(input);
    expect(history.at(-1)).toBe('session/new');
  });
  it('does not forward billing keys or application secrets', () => {
    expect(
      nativeEnv({
        PATH: 'ok',
        API_KEY: 'hidden',
        GH_TOKEN: 'hidden',
        PASSWORD: 'hidden',
        ANTHROPIC_API_KEY: 'hidden',
        OPENAI_API_KEY: 'hidden',
      }),
    ).toEqual({ PATH: 'ok' });
  });
  for (const Adapter of [CodexAdapter, ClaudeAdapter, AntigravityAdapter]) {
    it('streams, requests approval, persists session and completes ' + Adapter.name, async () => {
      const events: AdapterEvent[] = [];
      const writes: Obj[] = [];
      const calls: string[] = [];
      let approvals = 0;
      const launch: Launcher = (_command, _args, _cwd, emit) => ({
        write(msg) {
          writes.push(msg);
          if (msg.type === 'user') {
            void (async () => {
              await emit({ type: 'system', subtype: 'init', session_id: 'sess' });
              await emit({
                type: 'control_request',
                request_id: 'r',
                request: { subtype: 'can_use_tool', tool_name: 'Edit', input: { file_path: 'a' } },
              });
              await emit({
                type: 'stream_event',
                event: { delta: { type: 'text_delta', text: 'hello' } },
              });
              await emit({
                type: 'assistant',
                message: { content: [{ type: 'text', text: 'hello' }] },
              });
              await emit({
                type: 'result',
                subtype: 'success',
                total_cost_usd: 0.002,
                usage: { input_tokens: 1 },
              });
            })();
          }
        },
        close() {},
        async call(method, params): Promise<Obj> {
          calls.push(method);
          switch (method) {
            case 'initialize':
              return { protocolVersion: 1 };
            case 'account/read':
              return { account: { type: 'chatgpt' } };
            case 'model/list':
              return {
                data: [
                  { model: 'private', hidden: true, isDefault: true },
                  { model: 'another' },
                  { model: 'supported', isDefault: true },
                ],
              };
            case 'thread/start':
              expect(params.model).toBe('supported');
              return { thread: { id: 'sess' } };
            case 'turn/start': {
              await emit({
                method: 'item/commandExecution/requestApproval',
                id: 1,
                params: { command: "bash -lc 'test'" },
              });
              await emit({
                method: 'item/started',
                params: { item: { type: 'agentMessage', id: 'a', text: '' } },
              });
              await emit({
                method: 'item/agentMessage/delta',
                params: { itemId: 'a', delta: 'hello' },
              });
              await emit({
                method: 'item/completed',
                params: { item: { type: 'agentMessage', id: 'a', text: 'hello' } },
              });
              await emit({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
              return {};
            }
            case 'session/new':
              return { sessionId: 'sess' };
            case 'session/prompt': {
              await emit({
                method: 'session/request_permission',
                id: 1,
                params: {
                  toolCall: { title: 'test' },
                  options: [
                    { kind: 'allow_once', optionId: 'a' },
                    { kind: 'reject_once', optionId: 'b' },
                  ],
                },
              });
              await emit({
                method: 'session/update',
                params: {
                  sessionId: params.sessionId,
                  update: { sessionUpdate: 'agent_message_chunk', content: { text: 'hello' } },
                },
              });
              return { stopReason: 'end_turn' };
            }
            default:
              throw Error(method);
          }
        },
      });
      const session = await new Adapter(launch).start(opts, {
        emit: (e) => events.push(e),
        raw: () => {},
        requestApproval: async () => {
          approvals++;
          return { decision: 'deny', decidedBy: 'user' };
        },
      });
      await session.sendTurn(input);
      expect(approvals).toBe(1);
      expect(session.providerSessionId).toBe('sess');
      expect(events).toContainEqual(
        expect.objectContaining({ type: 'itemDelta', append: 'hello' }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          type: 'itemCompleted',
          body: { type: 'agent_message', text: 'hello' },
        }),
      );
      expect(events.at(-1)).toMatchObject({ type: 'turnCompleted', status: 'completed' });
      expect(JSON.stringify(writes)).toMatch(/decline|deny|optionId":"b/);
      if (Adapter === CodexAdapter) expect(calls).toContain('account/read');
    });
  }
  // A Claude CLI that answers every message and adds up its cost like the real one.
  function openClaude() {
    const starts: { args: string[]; closed: boolean; emit: (msg: Obj) => Promise<void> }[] = [];
    const adapter = new ClaudeAdapter((_cmd, args, _cwd, emit) => {
      const start = { args, closed: false, emit };
      starts.push(start);
      let cost = 0;
      return {
        close() {
          start.closed = true;
        },
        async call() {
          return {};
        },
        write(msg) {
          const text = JSON.stringify(msg);
          if (msg.type !== 'user' || text.includes('wait')) return;
          cost += 0.5;
          const usage = { input_tokens: 1 };
          void emit({ type: 'system', subtype: 'init', session_id: 'sess' });
          void emit({ type: 'result', subtype: 'success', total_cost_usd: cost, usage });
        },
      };
    });
    const events: AdapterEvent[] = [];
    const sink = {
      emit: (e: AdapterEvent) => events.push(e),
      raw() {},
      requestApproval: async () => ({ decision: 'deny' as const, decidedBy: 'user' as const }),
    };
    const session = () => adapter.start({ ...opts, interactive: true }, sink);
    return { adapter, starts, events, sink, session };
  }
  const running = (starts: { closed: boolean }[]) => starts.map((s) => !s.closed);
  it('keeps the CLI for the next message and starts it again only when it has to', async () => {
    const { starts, events, session: open } = openClaude();
    const session = await open();
    session.warm?.();
    expect(starts).toHaveLength(1);
    await session.sendTurn(input);
    await session.sendTurn(input);
    expect(running(starts)).toEqual([true]);
    // Every answer has its own cost although the CLI reports the sum.
    const costs = events.flatMap((e) => (e.type === 'turnCompleted' ? [e.usage?.costUsd] : []));
    expect(costs).toEqual([0.5, 0.5]);
    // Other permissions need other arguments. The conversation goes on.
    await session.updatePolicy({ ...opts.policy, network: 'on' });
    await session.sendTurn(input);
    expect(running(starts)).toEqual([false, true]);
    expect(starts[1]?.args.join(' ')).toContain('--resume sess');
    // Stopping ends the CLI and whatever it runs.
    const stopped = session.sendTurn({ ...input, text: 'wait' });
    await session.interrupt();
    await stopped;
    expect(running(starts)).toEqual([false, false]);
    expect(events.at(-1)).toMatchObject({ type: 'turnCompleted', status: 'interrupted' });
    // A question that nobody could answer leaves the CLI unusable.
    await session.sendTurn(input);
    await starts[2]?.emit({ type: 'control_request', request_id: 'x', request: {} });
    await session.sendTurn(input);
    expect(running(starts)).toEqual([false, false, false, true]);
    await session.dispose();
    expect(running(starts)).toEqual([false, false, false, false]);
  });
  it('keeps three CLIs at most and none for a role with a single message', async () => {
    const { adapter, starts, sink, session } = openClaude();
    const sessions = [await session(), await session(), await session(), await session()];
    for (const s of sessions) await s.sendTurn(input);
    expect(running(starts)).toEqual([false, true, true, true]);
    await (await adapter.start(opts, sink)).sendTurn(input);
    expect(running(starts)).toEqual([false, true, true, true, false]);
    await Promise.all(sessions.map((s) => s.dispose()));
    expect(running(starts)).not.toContain(true);
  });
  it('distinguishes subscription refusal from quota exhaustion and assistant text', async () => {
    for (const failed of [true, false]) {
      const events: AdapterEvent[] = [];
      const session = await new ClaudeAdapter((_cmd, _args, _cwd, emit) => ({
        close() {},
        async call() {
          return {};
        },
        write() {
          void emit({
            type: 'result',
            is_error: failed,
            subtype: failed ? 'error_during_execution' : 'success',
            result: "Claude Code can't use your Claude subscription",
          });
        },
      })).start(opts, {
        emit: (e) => events.push(e),
        raw() {},
        requestApproval: async () => {
          throw Error();
        },
      });
      await session.sendTurn(input);
      expect(events.at(-1)).toMatchObject(
        failed
          ? { status: 'failed', error: 'PROVIDER_SUBSCRIPTION_UNAVAILABLE' }
          : { status: 'completed' },
      );
    }
  });
  it('distinguishes a structured Claude rate limit from normal response text', async () => {
    const events: AdapterEvent[] = [];
    const session = await new ClaudeAdapter((_cmd, _args, _cwd, emit) => ({
      close() {},
      async call() {
        return {};
      },
      write() {
        void emit({ type: 'assistant', error: 'rate_limit', message: { content: [] } });
        void emit({ type: 'result', is_error: true, subtype: 'error_during_execution' });
      },
    })).start(opts, {
      emit: (e) => events.push(e),
      raw() {},
      requestApproval: async () => {
        throw Error();
      },
    });
    await session.sendTurn(input);
    expect(events.at(-1)).toMatchObject({
      type: 'turnCompleted',
      status: 'failed',
      error: 'PROVIDER_QUOTA_EXHAUSTED',
    });
  });
  it('reads only the current Codex windows without starting a turn', async () => {
    const calls: string[] = [];
    const bucket = { primary: { usedPercent: 23 }, secondary: { usedPercent: 97 } };
    const adapter = new CodexAdapter(() => ({
      write() {},
      close() {},
      async call(method) {
        calls.push(method);
        return {
          account: { type: 'chatgpt' },
          rateLimitsByLimitId: { codex: bucket, other: { primary: { usedPercent: 100 } } },
        };
      },
    }));
    expect(await adapter.capacity()).toEqual({ authenticated: true, remainingPercent: 3 });
    expect(calls).toEqual(['initialize', 'account/read', 'account/rateLimits/read']);
    expect(
      remainingQuota({ rateLimits: { primary: { usedPercent: 100, resetsAt: 1 } } }, 2000),
    ).toBeNull();
    expect(remainingQuota({ rateLimits: { rateLimitReachedType: 'usage_limit' } }, 0)).toBe(0);
    expect(remainingQuota({ rateLimits: { primary: { usedPercent: 'n/a' } } }, 0)).toBeNull();
  });
  it('lists visible ChatGPT models without starting a turn', async () => {
    const calls: string[] = [];
    const adapter = new CodexAdapter(() => ({
      write() {},
      close() {
        calls.push('close');
      },
      async call(method) {
        calls.push(method);
        if (method === 'account/read') return { account: { type: 'chatgpt' } };
        return {
          data: [{ model: 'visible', displayName: 'Available' }, { id: 'omit', hidden: true }, {}],
        };
      },
    }));
    expect(await adapter.listModels()).toMatchObject([{ id: 'visible', label: 'Available' }]);
    expect(calls).toEqual(['initialize', 'account/read', 'model/list', 'close']);
  });
  it('fails closed if a ChatGPT session is not available', async () => {
    const calls: string[] = [];
    const events: AdapterEvent[] = [];
    const session = await new CodexAdapter(() => ({
      write() {},
      close() {},
      async call(method) {
        calls.push(method);
        return { account: { type: 'apiKey' } };
      },
    })).start(opts, {
      emit: (e) => events.push(e),
      raw: () => {},
      requestApproval: async () => {
        throw Error();
      },
    });
    await session.sendTurn(input);
    expect(calls).toEqual(['initialize', 'account/read']);
    expect(events.at(-1)).toMatchObject({ type: 'turnCompleted', status: 'failed' });
  });
});

it('honors deny and ask over remembered approvals', () => {
  const req = {
    kind: 'command' as const,
    summary: 'test',
    command: 'pnpm test',
    options: [],
    providerRef: null,
  };
  expect(decidePermission(req, 'supervised', 'off', '.', undefined, true)).toBe('allow');
  expect(decidePermission(req, 'supervised', 'off', '.', 'deny', true)).toBe('deny');
  expect(decidePermission(req, 'supervised', 'off', '.', 'ask', true)).toBe('ask');
  expect(
    decidePermission(
      { ...req, command: 'pnpm test && another' },
      'supervised',
      'off',
      '.',
      undefined,
      true,
    ),
  ).toBe('ask');
});
it('rejects incomplete, duplicated or unsupported evaluator claims', () => {
  const spec = { plan: 'test', criteria: ['a', 'b'] };
  const a = { id: 1, result: 'pass', evidence: 'checked a' };
  const b = { ...a, id: 2 };
  const pass = (criteria: unknown[]) =>
    evaluate(spec, JSON.stringify({ criteria, summary: 'pass' })).passed;
  expect(pass([a, b])).toBe(true);
  for (const c of [[a], [a, a], [a, { ...b, evidence: ' ' }], [a, { ...b, result: 'not_tested' }]])
    expect(pass(c)).toBe(false);
});

it('limits retry context while preserving every approved criterion and full stored evidence', () => {
  const spec = { plan: 'unchanged', criteria: Array.from({ length: 24 }, (_, i) => String(i)) };
  const feedback = {
    summary: 's'.repeat(8000),
    criteria: spec.criteria.map((_, i) => ({
      id: i + 1,
      result: i === 0 ? ('pass' as const) : ('fail' as const),
      evidence: 'x'.repeat(4000),
    })),
  };
  const summary = retryFeedback(spec, feedback);
  expect(summary.passed).toEqual([1]);
  expect(summary.pending.map((r) => r.id)).toEqual(feedback.criteria.slice(1).map((r) => r.id));
  expect(summary.pending.reduce((n, r) => n + r.evidence.length, 0)).toBeLessThanOrEqual(8000);
  expect(summary.summary).toHaveLength(1000);
  expect(feedback.criteria[1]?.evidence).toHaveLength(4000);
  const row = { id: 1, result: 'pass' as const, evidence: 'ok' };
  const invalid = retryFeedback(
    { plan: 'x', criteria: ['a', 'b'] },
    { summary: '', criteria: [row, row] },
  );
  expect(invalid.pending.map((r) => r.result)).toEqual(['not_tested', 'not_tested']);
});

it('deduplicates findings and rejects unanchored or malformed reviews', () => {
  const row = { path: 'src/main.ts', line: 42, severity: 'major', body: 'Repro' };
  const parse = (findings: unknown[]) => reviewFindings(JSON.stringify({ findings }));
  expect(parse([row, row])).toEqual([row]);
  for (const bad of [
    { path: '../secret' },
    { path: 'C:/outside' },
    { path: '/abs' },
    { line: 0 },
    { severity: 'low' },
    { body: ' ' },
  ])
    expect(() => parse([{ ...row, ...bad }])).toThrow();
  expect(() => reviewFindings('looks good')).toThrow();
});
