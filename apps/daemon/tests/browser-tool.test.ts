import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { AdapterSink } from '@viber-desktop/adapter-sdk';
import type { NetworkMode } from '@viber-desktop/contracts';
import { afterEach, expect, it } from 'vitest';
import { describeMcp, mcpServers, saveMcp } from '../src/mcp.js';
import { open, repo, ScriptedAdapter, temp } from './helpers.js';

const stop: Array<() => unknown> = [];
afterEach(async () => {
  for (const f of stop.splice(0)) await f();
});
type Answer = { content?: Array<{ type: string; text?: string; mimeType?: string }> };

// Speaks to the server exactly as the CLIs do.
async function connect(network: NetworkMode) {
  const home = temp();
  const server = mcpServers(home, home, process.env, network)[0];
  if (!server?.command) throw new Error('No browser server');
  const child = spawn(server.command, server.args ?? [], { windowsHide: true });
  stop.push(
    () =>
      new Promise((resolve) => {
        child.once('exit', resolve);
        child.stdin.end();
      }),
  );
  const waits = new Map<number, (result: unknown) => void>();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    waits.get(message.id)?.(message.result);
  });
  let last = 0;
  const call = (method: string, params: object) =>
    new Promise<unknown>((resolve) => {
      waits.set(++last, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: last, method, params })}\n`);
    });
  await call('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  });
  return async (name: string, args: object = {}) =>
    (await call('tools/call', { name: `browser_${name}`, arguments: args })) as Answer;
}
const hasBrowser =
  process.platform === 'win32' &&
  [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].some((dir) =>
    existsSync(join(dir ?? '', 'Microsoft/Edge/Application/msedge.exe')),
  );

it.skipIf(!hasBrowser)(
  'opens, uses and photographs a local page, but no other site while the network is off',
  async () => {
    const seen: string[] = [];
    const web = createServer((request, response) => {
      seen.push(request.url ?? '');
      response.setHeader('content-type', 'text/html');
      response.end('<h1>Hello</h1><button onclick="this.textContent=\'Pressed\'">Press</button>');
    }).listen(0, '127.0.0.1');
    stop.push(() => web.close());
    await new Promise((resolve) => web.once('listening', resolve));
    const url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/page`;
    const browser = await connect('off');
    await browser('navigate', { url });
    expect(seen).toContain('/page');
    await browser('click', { element: 'Press', target: 'button' });
    const page = (await browser('snapshot')).content?.map((c) => c.text).join('\n');
    expect(page).toContain('Pressed');
    const shot = await browser('take_screenshot');
    expect(shot.content?.find((c) => c.type === 'image')?.mimeType).toBe('image/png');
    // The dead proxy answers before any name is looked up, so this needs no connection.
    const other = await browser('navigate', { url: 'http://example.com/' });
    expect(JSON.stringify(other)).toContain('ERR_PROXY_CONNECTION_FAILED');
  },
  60000,
);

it('can be turned off but not replaced, and ignores a project that uses its name', () => {
  const home = temp();
  const root = temp();
  const names = () => mcpServers(home, root, {}, 'on').map((s) => s.name);
  writeFileSync(
    join(root, '.mcp.json'),
    JSON.stringify({
      mcpServers: { Viber_Desktop_Browser: { command: 'node' }, db: { command: 'x' } },
    }),
  );
  expect(names()).toEqual(['viber_desktop_browser', 'db']);
  expect(mcpServers(home, root).map((s) => s.name)).toEqual(['db']);
  expect(() => saveMcp(home, 'viber_desktop_browser', { command: 'node' })).toThrow('reserved');
  saveMcp(home, 'viber_desktop_browser', { disabled: true });
  expect(names()).toEqual(['db']);
  expect(describeMcp(home, root)[0]).toMatchObject({ source: 'builtin', enabled: false });
  saveMcp(home, 'viber_desktop_browser', { disabled: false });
  expect(names()).toEqual(['viber_desktop_browser', 'db']);
});

it('keeps the pictures a tool returned and leaves out anything that is not a picture', async () => {
  const run = async (_: unknown, _opts: unknown, _text: string, sink: AdapterSink) =>
    sink.emit({
      type: 'itemCompleted',
      itemId: 'itm_shot' as never,
      body: {
        type: 'tool_call',
        server: 'viber_desktop_browser',
        tool: 'x',
        input: {},
        readOnly: false,
      },
      images: [
        { data: Buffer.from('picture').toString('base64'), mimeType: 'image/png' },
        { data: 'AA==', mimeType: 'text/html' },
      ],
    });
  const home = temp();
  const { call, project, settled } = await open([new ScriptedAdapter(run, run)], home);
  const { id } = await call('thread.start', {
    projectId: await project(await repo()),
    provider: 'codex',
    input: { text: 'go' },
  });
  const { items } = await settled(id);
  const images = items.flatMap((i) => (i.type === 'tool_call' ? (i.images ?? []) : []));
  expect(images).toHaveLength(1);
  const folder = join(home, 'data', 'uploads');
  expect(readFileSync(join(folder, `${images[0]}.png`), 'utf8')).toBe('picture');
  expect(JSON.parse(readFileSync(join(folder, `${images[0]}.json`), 'utf8')).mime).toBe(
    'image/png',
  );
}, 60000);
