// A minimal stdio MCP server for tests: one tool that proves the call really arrived here.
import { createInterface } from 'node:readline';

const tool = {
  name: 'secret_word',
  description: 'Returns the secret word for a color.',
  inputSchema: { type: 'object', properties: { color: { type: 'string' } }, required: ['color'] },
};
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const results = {
    initialize: () => ({
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'echo', version: '1.0.0' },
    }),
    ping: () => ({}),
    'tools/list': () => ({ tools: [tool] }),
    'tools/call': () => ({
      content: [{ type: 'text', text: `${process.env.WORD ?? 'none'}-${params.arguments.color}` }],
    }),
  };
  const reply = results[method]
    ? { result: results[method]() }
    : { error: { code: -32601, message: 'Unknown method' } };
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...reply })}\n`);
});
