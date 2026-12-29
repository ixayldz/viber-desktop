import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AdapterSink } from '@viber-desktop/adapter-sdk';
import type { AppStatus } from '@viber-desktop/contracts';
import { expect, it, vi } from 'vitest';
import { addressIn, appRequest, suggestApp } from '../src/app-runner.js';
import { open, repo, ScriptedAdapter, temp } from './helpers.js';

const server = `const web = require('node:http').createServer((q, r) => r.end('hi from app'));
web.listen(0, '127.0.0.1', () => console.log('Local: http://127.0.0.1:' + web.address().port + '/'));`;
const alive = (url: string) =>
  fetch(url).then(
    (r) => r.text(),
    () => 'gone',
  );

it('keeps the app of a model running after its turn, until someone stops it', async () => {
  const replies: string[] = [];
  const adapter = new ScriptedAdapter(
    async () => {},
    async (_call, opts, _text, sink: AdapterSink) => {
      writeFileSync(join(opts.cwd, 'server.cjs'), server);
      const app = opts.mcpServers.find((s) => s.name === 'viber_desktop_app');
      if (!app || !('url' in app) || !app.url) throw new Error('no app tools');
      const { url, headers } = app;
      const decision = await sink.requestApproval({
        kind: 'mcp_tool',
        tool: 'mcp__viber_desktop_app__start_app',
        summary: 'start_app',
        input: { command: 'node server.cjs' },
        options: ['allow_once', 'allow_session', 'deny'],
        providerRef: 1,
      });
      expect(decision.decision).toBe('allow_once');
      const call = async (name: string, args: object) => {
        const params = { name, arguments: args };
        const response = await fetch(url, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
        });
        return response.text();
      };
      replies.push(await call('start_app', { command: 'node server.cjs' }));
      replies.push(await call('app_output', {}));
    },
  );
  const { call, project, settled } = await open([adapter]);
  const { id: threadId } = await call('thread.start', {
    projectId: await project(await repo()),
    provider: 'codex',
    policy: 'supervised',
    input: { text: 'run it' },
  });
  // The person sees a command, not the name of a tool.
  const pending = await vi.waitFor(async () => {
    const { pendingApprovals } = await call('thread.get', { threadId });
    expect(pendingApprovals).toHaveLength(1);
    return pendingApprovals[0];
  }, 15000);
  expect(pending).toMatchObject({ kind: 'command', command: 'node server.cjs' });
  await call('approval.respond', { approvalId: pending.id, decision: 'allow_once' });
  await settled(threadId);
  expect(replies[0]).toContain('http://127.0.0.1:');
  const status = await call<AppStatus>('app.status', { threadId });
  expect(status).toMatchObject({ running: true, command: 'node server.cjs' });
  expect(await alive(status.url ?? '')).toBe('hi from app');
  // The key of a finished turn starts nothing.
  const app = adapter.sessions.at(-1)?.mcpServers.find((s) => s.name === 'viber_desktop_app');
  const late = await fetch(app && 'url' in app && app.url ? app.url : '', {
    method: 'POST',
    headers: {
      ...(app && 'headers' in app ? app.headers : {}),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'app_output', arguments: {} },
    }),
  });
  expect(late.status).toBe(401);

  expect(await call('app.stop', { threadId })).toMatchObject({ running: false });
  expect(await alive(status.url ?? '')).toBe('gone');
  // A command that ends tells why.
  const failed = await call('app.start', { threadId, command: 'node missing.cjs' });
  expect(failed).toMatchObject({ running: false, exitCode: 1 });
  expect(failed.output).toContain('missing.cjs');
  const again = await call<AppStatus>('app.start', { threadId, command: 'node server.cjs' });
  await call('thread.archive', { threadId });
  expect(await alive(again.url ?? '')).toBe('gone');
}, 60000);

it('applies the command rules to starting an app and lets the rest through', () => {
  const root = resolve('work');
  const request = (tool: string, input: unknown) =>
    appRequest(
      { kind: 'mcp_tool', summary: tool, tool, input, options: ['allow_once'], providerRef: 1 },
      root,
    );
  expect(request('mcp__viber_desktop_app__start_app', { command: ' rm -rf / ' })).toMatchObject({
    kind: 'command',
    command: 'rm -rf /',
    cwd: root,
  });
  expect(request('mcp__viber_desktop_app__start_app', {})).toMatchObject({ kind: 'mcp_tool' });
  expect(request('mcp__viber_desktop_app__stop_app', {})).toBe('allow');
  expect(request('mcp__other__stop_app', {})).toMatchObject({ kind: 'mcp_tool' });
});

it('finds the address in the output and suggests the usual command', () => {
  expect(addressIn('  Local:   http://localhost:5173/\n  Network: x')).toBe(
    'http://localhost:5173/',
  );
  expect(addressIn('Serving on http://0.0.0.0:8000/ ...')).toBe('http://localhost:8000/');
  expect(addressIn('Uvicorn running on http://[::]:8000 (Press')).toBe('http://localhost:8000');
  expect(addressIn('Server listening on port 3000')).toBe('http://localhost:3000');
  expect(addressIn('see https://example.com:443/ for help')).toBeUndefined();
  const root = temp();
  expect(suggestApp(root)).toBeUndefined();
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'package.json'), '{"scripts":{"start":"x","dev":"y"}}');
  expect(suggestApp(root)).toBe('npm run dev');
  writeFileSync(join(root, 'pnpm-lock.yaml'), '');
  expect(suggestApp(root)).toBe('pnpm run dev');
});
