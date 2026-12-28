import {
  ClaudeAdapter,
  claudeArgs,
  claudeCommandResult,
  claudeEnv,
} from '@viber-desktop/adapter-claude';
import {
  type AdapterApprovalRequest,
  type AdapterEvent,
  type ApprovalDecision,
  type EffectivePolicy,
  launch,
  type Obj,
  obj,
} from '@viber-desktop/adapter-sdk';
import { commandGuard, decidePermission, permissionKey } from '@viber-desktop/policy';
import { describe, expect, it, vi } from 'vitest';

const cwd = process.cwd();
const policy: EffectivePolicy = {
  mode: 'supervised',
  readOnly: false,
  workspacePath: cwd,
  network: 'off',
};
const input = {
  turnId: 'turn',
  text: 'test',
  rawInput: { text: 'test' },
  planOnly: false,
  imagePaths: [],
  mentionPaths: [],
};
const bash = (id: string, command: string) => ({
  type: 'assistant',
  message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] },
});
const ask = (id: string, tool: string, args: Obj) => ({
  type: 'control_request',
  request_id: id,
  request: { subtype: 'can_use_tool', tool_name: tool, input: args },
});
const result = (id: string, content: string, is_error = false) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] },
});

async function play(messages: Obj[], decide: ApprovalDecision, readOnly = false) {
  const events: AdapterEvent[] = [];
  const requests: AdapterApprovalRequest[] = [];
  const responses: Obj[] = [];
  let env: Record<string, string> | undefined;
  const adapter = new ClaudeAdapter((_cmd, _args, _cwd, emit, _fail, extra) => {
    env = extra;
    return {
      close() {},
      async call() {
        return {};
      },
      write(msg) {
        if (msg.type === 'control_response') responses.push(obj(obj(msg.response).response));
        if (msg.type !== 'user') return;
        void (async () => {
          for (const m of messages) await emit(m);
          await emit({ type: 'result', subtype: 'success' });
        })();
      },
    };
  });
  const session = await adapter.start(
    {
      threadId: 't',
      cwd,
      policy: { ...policy, readOnly },
      systemPromptAppend: '',
      mcpServers: [],
      env: {},
    },
    {
      emit: (e) => events.push(e),
      raw() {},
      requestApproval: async (r) => {
        requests.push(r);
        return decide;
      },
    },
  );
  await session.sendTurn(input);
  return { events, requests, responses, env };
}

describe('Claude commands', () => {
  it('offers Bash only to turns that may write and keeps every request with Viber Desktop', () => {
    const tools = (p: EffectivePolicy) => {
      const args = claudeArgs(p, '');
      const settings = JSON.parse(args[args.indexOf('--settings') + 1] ?? '');
      expect(settings).toMatchObject({
        disableAllHooks: true,
        disableSkillShellExecution: true,
        permissions: { disableBypassPermissionsMode: 'disable' },
      });
      expect(settings.permissions.ask).toEqual(expect.arrayContaining(['Bash', 'mcp__*']));
      expect(settings.permissions.ask.includes('Edit')).toBe(p.mode !== 'auto_edits');
      return args[args.indexOf('--tools') + 1]?.split(',');
    };
    expect(tools(policy)).toContain('Bash');
    expect(tools({ ...policy, mode: 'auto_edits' })).toContain('Bash');
    expect(tools({ ...policy, mode: 'read_only', readOnly: true })).toEqual([
      'Read',
      'Grep',
      'Glob',
    ]);
  });

  it('asks with the exact command, honors a session approval and records the outcome', async () => {
    const command = 'pnpm test';
    const { events, requests, responses, env } = await play(
      [
        bash('a', command),
        ask('r1', 'Bash', { command, description: 'Run tests\nhidden second line' }),
        result('a', 'Exit code 3\nbad', true),
        ask('r2', 'Write', { file_path: 'a.txt', content: 'x' }),
      ],
      { decision: 'allow_session', decidedBy: 'user' },
    );
    expect(env).toEqual(claudeEnv);
    expect(requests[0]).toMatchObject({ kind: 'command', command, cwd, summary: 'Run tests' });
    expect(requests[1]).toMatchObject({ kind: 'file_write', paths: ['a.txt'] });
    expect(responses.map((r) => r.behavior)).toEqual(['allow', 'allow']);
    expect(responses[0]).not.toHaveProperty('updatedPermissions');
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'itemCompleted',
        status: 'failed',
        body: { type: 'command', command, cwd, output: 'bad', exitCode: 3 },
      }),
    );
  });

  it('shows a written file once, as a change', async () => {
    const write = { type: 'tool_use', id: 'w', name: 'Write', input: { file_path: 'a.txt' } };
    const { events } = await play(
      [{ type: 'assistant', message: { content: [write] } }, result('w', 'ok')],
      { decision: 'allow_once', decidedBy: 'user' },
    );
    const done = events.filter((e) => e.type === 'itemCompleted');
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({
      status: 'completed',
      body: { type: 'file_change', changes: [{ path: 'a.txt' }] },
    });
  });

  it('returns the reason for a refusal and lets the policy judge every request', async () => {
    const denied = await play([ask('r', 'Bash', { command: 'pnpm test' })], {
      decision: 'deny',
      decidedBy: 'user',
      feedback: 'Use vitest',
    });
    expect(denied.responses).toEqual([{ behavior: 'deny', message: 'Use vitest' }]);
    const allow: ApprovalDecision = { decision: 'allow_once', decidedBy: 'user' };
    const { requests } = await play(
      [
        ask('a', 'WebFetch', { url: 'https://example.com/x' }),
        ask('b', 'Bash', { command: 'pnpm test' }),
        ask('c', 'mcp__db__query', { sql: 'select 1' }),
        ask('d', 'Brand New Tool', {}),
      ],
      allow,
      true,
    );
    expect(requests.map((r) => r.kind)).toEqual(['network', 'command', 'mcp_tool', 'other']);
    // Read-only turns reach neither commands nor tools, whatever the adapter forwards.
    const judge = (mode: 'read_only' | 'supervised', network: 'on' | 'off') =>
      requests.map((r) => decidePermission(r, mode, network, cwd, undefined, true));
    expect(judge('read_only', 'on')).toEqual(['allow', 'deny', 'deny', 'deny']);
    expect(judge('supervised', 'off')).toEqual(['deny', 'allow', 'allow', 'allow']);
    expect(
      requests.map((r) => decidePermission(r, 'supervised', 'on', cwd, undefined, false)),
    ).toEqual(['ask', 'ask', 'ask', 'ask']);
  });

  it('reads exit codes and drops the working directory note added by the CLI', () => {
    const note = 'Shell cwd was reset to C:\\work\\app';
    expect(claudeCommandResult({ content: 'ok\n' + note }, {})).toEqual({
      output: 'ok',
      exitCode: 0,
    });
    expect(claudeCommandResult({ content: note }, {})).toEqual({ output: '', exitCode: 0 });
    expect(claudeCommandResult({ content: note + '\nmore' }, {}).output).toBe(note + '\nmore');
    expect(claudeCommandResult({ content: [{ type: 'text', text: 'x' }] }, {}).output).toBe('x');
    expect(claudeCommandResult({ content: 'Exit code 127', is_error: true }, {})).toEqual({
      output: '',
      exitCode: 127,
    });
    // A refusal has no exit code, and a search without matches is not a clean zero.
    expect(claudeCommandResult({ content: 'Denied', is_error: true }, {}).exitCode).toBeUndefined();
    expect(
      claudeCommandResult({ content: '' }, { returnCodeInterpretation: 'No matches found' })
        .exitCode,
    ).toBeUndefined();
  });
});

describe('command guard', () => {
  it.each([
    'rm -rf /',
    'rm -rf /*',
    'sudo rm -fr ~',
    'rm -r -f "$HOME/"',
    'rm --recursive --force C:\\',
    'rm -rf /c',
    'rm -rf C:/Users/me',
    'rm -rf /home/me/*',
    'cd app && rm -rf ~/',
    'bash -c "rm -rf /"',
    'echo $(rm -rf /)',
    'Remove-Item -Recurse -Force C:\\',
    'cmd /c rd /s /q C:\\',
  ])('blocks recursive deletion: %s', (command) => {
    expect(commandGuard(command)?.id).toBe('builtin-rm-root');
  });
  it.each([
    'git push --force origin main',
    'git push origin main --force',
    'git push -f origin HEAD:master',
    'git push origin +main',
    'git -C repo push origin main --force-with-lease',
  ])('blocks force pushes to protected branches: %s', (command) => {
    expect(commandGuard(command)?.id).toBe('builtin-force-push-protected');
  });
  it.each(['cat ~/.ssh/id_rsa', 'cat "C:\\Users\\me\\.aws\\credentials"', 'cp id_rsa.pub x'])(
    'blocks credential files: %s',
    (command) => {
      expect(commandGuard(command)?.id).toBe('builtin-secrets-read');
    },
  );
  it('blocks the local Viber Desktop key but not its worktrees', () => {
    expect(commandGuard('cat ~/.viber-desktop/local-token')?.id).toBe('builtin-secrets-read');
    expect(commandGuard('ls C:/Users/me/.viber-desktop/worktrees/a')).toBeUndefined();
  });
  it.each([
    'rm -rf node_modules dist',
    'rm -rf ./build/',
    'rm -rf ~/projects/app/dist',
    'rm notes.txt',
    'cmd /c rd /s /q build',
    'docker run --rm -it image /bin/sh',
    'git push origin main',
    'git push --force origin feature',
    'pnpm test',
  ])('leaves ordinary commands to the user: %s', (command) => {
    expect(commandGuard(command)).toBeUndefined();
  });
  it('wins over every mode and remembered approval', () => {
    const req = {
      kind: 'command' as const,
      summary: 'x',
      command: 'rm -rf /',
      options: [],
      providerRef: null,
    };
    for (const mode of ['supervised', 'auto_edits', 'full'] as const)
      expect(decidePermission(req, mode, 'on', cwd, 'allow', true)).toBe('deny');
  });
  it('remembers a write for the same file only and still asks for sensitive ones', () => {
    const write = (path: string) => ({
      kind: 'file_write' as const,
      summary: 'x',
      paths: [path],
      options: [],
      providerRef: null,
    });
    expect(permissionKey(write('a.txt'))).toBe(permissionKey(write('a.txt')));
    expect(permissionKey(write('a.txt'))).not.toBe(permissionKey(write('b.txt')));
    const judge = (path: string) =>
      decidePermission(write(path), 'supervised', 'off', cwd, undefined, true);
    expect(judge('a.txt')).toBe('allow');
    for (const path of ['.env.local', '.git/config', '../outside.txt'])
      expect(judge(path)).toBe('ask');
  });
});

it('ends descendants together with the provider process', async () => {
  const child = 'setInterval(()=>{},1000)';
  const parent = `const c=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(child)}],{stdio:'ignore'});console.log(JSON.stringify({pid:c.pid,env:process.env.VIBER_DESKTOP_TEST_EXTRA}));setInterval(()=>{},1000)`;
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const first = await new Promise<{ msg: Obj; close: () => void }>((resolve, reject) => {
    const wire = launch(
      process.execPath,
      ['-e', parent],
      cwd,
      async (msg) => resolve({ msg, close: () => wire.close() }),
      reject,
      { VIBER_DESKTOP_TEST_EXTRA: 'yes' },
    );
  });
  const pid = Number(first.msg.pid);
  expect(first.msg.env).toBe('yes');
  expect(alive(pid)).toBe(true);
  first.close();
  await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 10000 });
}, 20000);
