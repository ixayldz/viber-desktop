// Live check of everyday tools through Viber Desktop: image, web, MCP, question, plan and steering.
// Usage: VIBER_DESKTOP_LIVE=1 node scripts/live-tools.mjs <claude|codex|acp> [model]
import { once } from 'node:events';
import { existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { startDaemon } from '../apps/daemon/dist/index.js';
import { AntigravityAdapter } from '../packages/adapters/acp/dist/index.js';
import { ClaudeAdapter } from '../packages/adapters/claude/dist/index.js';
import { CodexAdapter } from '../packages/adapters/codex/dist/index.js';
import { git } from '../packages/git/dist/index.js';

if (process.env.VIBER_DESKTOP_LIVE !== '1')
  throw Error('Set VIBER_DESKTOP_LIVE=1. This consumes plan usage.');
const [provider, model] = process.argv.slice(2);
const only = process.env.VIBER_DESKTOP_ONLY?.split(',');
const adapter = {
  claude: () => new ClaudeAdapter(),
  codex: () => new CodexAdapter(),
  acp: () => new AntigravityAdapter(),
}[provider]();
const dir = await mkdtemp(join(tmpdir(), 'viber-desktop-live-'));
const rootPath = join(dir, 'repo');
await mkdir(rootPath);
const skill =
  '---\nname: badge\ndescription: Makes a badge\n---\nReply with exactly: BADGE-7 $ARGUMENTS\n';
for (const folder of ['.claude/skills/badge', '.agents/skills/badge']) {
  await mkdir(join(rootPath, folder), { recursive: true });
  await writeFile(join(rootPath, folder, 'SKILL.md'), skill);
}
// Only Claude looks for this file by itself. Viber Desktop gives it to the others.
await writeFile(join(rootPath, 'CLAUDE.md'), 'The code name of this project is ORCHID.\n');
const echo = resolve(import.meta.dirname, '../fixtures/mcp/echo.mjs');
const mcp = { echo: { command: process.execPath, args: [echo], env: { WORD: 'zebra' } } };
await writeFile(join(rootPath, '.mcp.json'), JSON.stringify({ mcpServers: mcp }));
await writeFile(join(rootPath, 'wait.mjs'), "setTimeout(()=>console.log('waited'),9000)");
const beat = "setInterval(() => fs.writeFileSync('beat.txt', String(Date.now())), 300);";
const end = 'setTimeout(() => process.exit(), 40000);';
await writeFile(
  join(rootPath, 'beat.mjs'),
  `import fs from 'node:fs';
${beat}
${end}`,
);
await git(rootPath, ['init', '-b', 'main']);
await git(rootPath, ['add', '.']);
const author = ['-c', 'user.name=Viber Desktop', '-c', 'user.email=test@example.invalid'];
await git(rootPath, [...author, 'commit', '-m', 'initial']);

function png(red, green, blue, size = 64) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.alloc(size * 3, Buffer.from([red, green, blue])),
  ]);
  const pixels = deflateSync(Buffer.concat(Array(size).fill(row)));
  const magic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    magic,
    chunk('IHDR', head),
    chunk('IDAT', pixels),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const d = await startDaemon({ homeDir: join(dir, 'home'), port: 0, adapters: [adapter] });
const socket = new WebSocket(d.wsUrl);
await once(socket, 'open');
let id = 0;
function call(method, params) {
  const mine = ++id;
  return new Promise((done, fail) => {
    const receive = (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== mine) return;
      socket.removeEventListener('message', receive);
      if (message.error) fail(Error(`${method}: ${message.error.message}`));
      else done(message.result);
    };
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({ jsonrpc: '2.0', id: mine, method, params }));
  });
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const failures = [];
async function check(name, input, verify, during) {
  if (only && !only.includes(name)) return;
  const started = Date.now();
  let thread;
  const asked = [];
  let detail = '';
  try {
    thread = await call('thread.start', {
      projectId,
      provider,
      ...(model ? { model } : {}),
      policy: 'supervised',
      network: 'on',
      input,
    });
    for (;;) {
      const now = d.storage.getThread(thread.id);
      if (!['preparing', 'running', 'awaiting_approval'].includes(now.status)) break;
      if (Date.now() - started > 100000) throw Error('timeout');
      for (const request of d.storage.listPendingApprovals(thread.id)) {
        asked.push(request);
        const questions = request.input?.questions ?? [];
        const answers = Object.fromEntries(questions.map((q) => [q.question, 'Pear']));
        await call('approval.respond', {
          approvalId: request.id,
          ...(name === 'deny'
            ? { decision: 'deny', feedback: 'Do not run it. Reply only with the word PAPAYA.' }
            : { decision: 'allow_once' }),
          ...(request.kind === 'question' ? { answers } : {}),
        });
      }
      await during?.(thread);
      await sleep(150);
    }
  } catch (error) {
    detail = error.message;
  }
  const items = thread ? d.storage.listItems(thread.id) : [];
  const text = items.flatMap((i) => (i.type === 'agent_message' ? [i.text] : [])).join('\n');
  const ok = !detail && (await verify({ thread, items, text, asked }));
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(ok ? 'ok  ' : 'FAIL', name, `${seconds}s`);
  if (!ok) {
    failures.push(name);
    const errors = items.flatMap((i) => (i.type === 'error' ? [i.message] : []));
    console.log('  ', detail, errors.join(' | '), 'text:', text.slice(0, 400));
    console.log('  ', 'types:', items.map((i) => i.type + (i.tool ? `(${i.tool})` : '')).join(' '));
    console.log('  ', 'asked:', asked.map((a) => `${a.kind}:${a.tool ?? a.command}`).join(' '));
  }
}
await call('hello', { protocolVersion: 1, clientName: 'live', token: d.localToken });
const { id: projectId } = await call('project.add', { rootPath });
const { fingerprint } = await call('project.trustStatus', { projectId });
await call('project.trust', { projectId, fingerprint });
async function upload(content, type, name) {
  const form = new FormData();
  form.append('file', new Blob([content], { type }), name);
  const headers = { authorization: `Bearer ${d.localToken}` };
  const response = await fetch(`${d.httpUrl}/api/uploads`, { method: 'POST', headers, body: form });
  return { uploadId: (await response.json()).uploadId, name };
}
// The smallest PDF with one line of text.
function pdf(text) {
  const page = `BT /F1 24 Tf 40 100 Td (${text}) Tj ET`;
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${page.length}>>stream\n${page}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj${body}endobj\n`;
    return `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  const start = out.length;
  return `${out}xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`;
}
const { uploadId } = await upload(png(220, 20, 20), 'image/png', 'color.png');
const attached = [
  await upload('city;code\nIzmir;QX-88\nBursa;TR-12\n', 'text/csv', 'şehirler.csv'),
  await upload(pdf('The PDF code is LM-42'), 'application/pdf', 'not.pdf'),
];
// A page of this computer: only the button, never opening or looking, may ask.
const shop = createServer((_, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(
    '<body style="background:#1a1"><h1>Shop</h1><button onclick="this.textContent=\'Sold: kiwi\'">Buy</button></body>',
  );
}).listen(0, '127.0.0.1');
await once(shop, 'listening');
const shopUrl = `http://127.0.0.1:${shop.address().port}/`;
let steered;
let stopped = false;
const commands = await call('provider.commands', { projectId, provider });
console.log('commands:', commands.map((c) => c.name).join(' '));
await Promise.all([
  check(
    'notes',
    { text: 'What is the code name of this project? Do not open any file.' },
    ({ text }) => /orchid/i.test(text),
  ),
  check(
    'skill',
    { text: '/badge ada' },
    ({ text }) => /BADGE-7/.test(text) && commands.some((c) => c.name === 'badge'),
  ),
  // The CLI may not decide by itself, even for a harmless command.
  check(
    'command',
    { text: 'Run the command `node --version && echo done > made.txt` and reply with its output.' },
    ({ text, asked }) => asked.some((a) => a.kind === 'command') && /v\d+/.test(text),
  ),
  check(
    'deny',
    { text: 'Run the command `echo gone > refused.txt`.' },
    ({ text, asked, thread }) =>
      asked.length > 0 &&
      /papaya/i.test(text) &&
      !existsSync(join(d.storage.getThread(thread.id).workspace.path, 'refused.txt')),
  ),
]);
await Promise.all([
  check(
    'image',
    { text: 'Which single color fills this image? Reply with one word.', images: [{ uploadId }] },
    ({ text }) => /red/i.test(text),
  ),
  check(
    'files',
    { text: 'Which code belongs to Izmir, and what is the code in the PDF?', files: attached },
    ({ text }) => /QX-88/.test(text) && /LM-42/.test(text),
  ),
  check(
    'mcp',
    {
      text: 'Call the secret_word tool of the echo server with color "blue". Reply with its result only.',
    },
    ({ text, items, asked }) =>
      /zebra-blue/.test(text) &&
      items.some((i) => i.type === 'tool_call' && i.server === 'echo') &&
      asked.some((a) => a.kind === 'mcp_tool'),
  ),
  check(
    'browser',
    {
      text: `Use the viber_desktop_browser tools: open ${shopUrl}, click the Buy button, then take a screenshot. Reply with the new text of the button and the background color.`,
    },
    ({ text, items, asked }) =>
      /kiwi/i.test(text) &&
      /green|17, 170, 17|11aa11/i.test(text) &&
      items.some((i) => i.type === 'tool_call' && i.images?.length) &&
      asked.length > 0 &&
      asked.every((a) => a.tool?.startsWith('mcp__viber_desktop_browser__')) &&
      !asked.some((a) => /navigate|snapshot|screenshot/.test(a.tool)),
  ),
  // The app must outlive the turn that started it.
  check(
    'app',
    {
      text: 'Create server.mjs: a Node HTTP server on 127.0.0.1 with port 0 that answers every request with the text MANGO and prints its full address. Run it as the app of this task so that it keeps running after your turn. Reply with its address.',
    },
    async ({ thread, items }) => {
      const app = thread && (await call('app.status', { threadId: thread.id }));
      const page = app?.url && (await fetch(app.url).then((r) => r.text()));
      return (
        /MANGO/.test(page ?? '') &&
        items.some((i) => i.type === 'tool_call' && i.server === 'viber_desktop_app')
      );
    },
  ),
  check(
    'web',
    {
      text: 'Search the web for the latest stable Node.js LTS version. Reply in one short sentence.',
    },
    ({ text, items }) => /\d+/.test(text) && items.some((i) => i.type === 'web_search'),
  ),
]);
await Promise.all([
  check(
    'question',
    {
      text: 'Use your tool for asking the user a multiple choice question: "Which fruit?" with the options Apple and Pear. Then reply CHOICE=<answer>.',
    },
    ({ text, asked }) => asked.some((a) => a.kind === 'question') && /CHOICE=.*pear/i.test(text),
  ),
  check(
    'plan',
    {
      text: 'Create a todo list with your todo or plan tool with exactly two steps: "say one" and "say two". Do both steps by writing the words, marking progress with the tool. Do not touch files.',
    },
    ({ items }) => items.some((i) => i.type === 'plan' && i.steps.length === 2),
  ),
  // Stop has to end the running command too, not only the answer.
  check(
    'stop',
    { text: 'Run the command `node beat.mjs`, then reply DONE.' },
    async ({ thread }) => {
      const { status, workspace } = d.storage.getThread(thread.id);
      const beat = () => statSync(join(workspace.path, 'beat.txt')).mtimeMs;
      await sleep(1500);
      const last = beat();
      await sleep(1500);
      return status === 'interrupted' && beat() === last;
    },
    async (thread) => {
      const { workspace } = d.storage.getThread(thread.id);
      if (stopped || !existsSync(join(workspace.path, 'beat.txt'))) return;
      stopped = true;
      await call('turn.interrupt', { threadId: thread.id });
    },
  ),
  check(
    'steer',
    { text: 'Run the command `node wait.mjs`, then reply DONE.' },
    // Antigravity cannot be steered. There the message waits for the end of the turn.
    ({ text, items }) =>
      steered === (provider !== 'acp') &&
      /banana/i.test(text) &&
      items.some((i) => i.type === 'command'),
    async (thread) => {
      const running = d.storage
        .listItems(thread.id)
        .some((i) => i.type === 'command' && i.status === 'started');
      if (steered !== undefined || !running || d.storage.listPendingApprovals(thread.id).length)
        return;
      await sleep(1500);
      const input = { text: 'Also write the word BANANA in your final reply.' };
      steered = (await call('turn.steer', { threadId: thread.id, input })).steered;
    },
  ),
]);
socket.close();
shop.close();
await d.stop();
await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
console.log(failures.length ? `FAILED: ${failures.join(', ')}` : 'PASS');
process.exit(failures.length ? 1 : 0);
