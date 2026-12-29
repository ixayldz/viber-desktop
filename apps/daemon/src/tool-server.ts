import { randomBytes } from 'node:crypto';
import type { McpServerConfig } from '@viber-desktop/adapter-sdk';
import type { Thread } from '@viber-desktop/contracts';
import { z } from 'zod';

// Tools that Viber Desktop itself offers to a running task, over the MCP Streamable HTTP transport.
export interface ToolServer {
  readonly name: string;
  readonly path: string;
  readonly tools: unknown[];
  // The task that a key belongs to, while that task may use these tools.
  caller(key: string | undefined): Thread | undefined;
  // A model that gets ready before its message may already ask which tools there are.
  knows(key: string | undefined): boolean;
  call(thread: Thread, name: string, args: unknown, signal: AbortSignal): Promise<unknown>;
}

// One random key per task. The CLI process of that task is the only one that learns it.
export class TaskKeys {
  private readonly keys = new Map<string, Thread['id']>();
  private of(id: Thread['id']) {
    const known = [...this.keys].find(([, owner]) => owner === id)?.[0];
    const key = known ?? randomBytes(32).toString('hex');
    this.keys.set(key, id);
    return key;
  }
  revoke(id: string) {
    for (const [key, owner] of this.keys) if (owner === id) this.keys.delete(key);
  }
  find(key: string | undefined) {
    return key ? this.keys.get(key) : undefined;
  }
  config(server: ToolServer, baseUrl: string, id: Thread['id'], timeoutMs: number) {
    const headers = { Authorization: `Bearer ${this.of(id)}` };
    const config: McpServerConfig = {
      name: server.name,
      url: baseUrl + server.path,
      headers,
      timeoutMs,
    };
    return config;
  }
}
export const describeTools = (
  tools: Record<string, { description: string; input: z.ZodType }>,
): unknown[] =>
  Object.entries(tools).map(([name, { description, input }]) => ({
    name,
    description,
    inputSchema: z.toJSONSchema(input, { io: 'input' }),
  }));

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
// One JSON-RPC message. Notifications get no answer.
export async function answerMcp(
  server: ToolServer,
  thread: Thread | undefined,
  body: unknown,
  signal: AbortSignal,
) {
  const msg = (body ?? {}) as { id?: unknown; method?: string; params?: Record<string, unknown> };
  if (msg.id === undefined || msg.id === null) return undefined;
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize': {
      const wanted = String(msg.params?.protocolVersion);
      return reply({
        protocolVersion: versions.includes(wanted) ? wanted : versions[1],
        capabilities: { tools: {} },
        serverInfo: { name: server.name, version: '1' },
      });
    }
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: server.tools });
    case 'tools/call': {
      const text = (value: unknown, isError = false) =>
        reply({ content: [{ type: 'text', text: value }], isError });
      try {
        if (!thread) throw new Error('No task is running');
        const { name, arguments: args } = msg.params ?? {};
        return text(JSON.stringify(await server.call(thread, String(name), args, signal)));
      } catch (err) {
        return text(err instanceof Error ? err.message : 'Failed', true);
      }
    }
    default:
      return {
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: 'Unknown method' },
      };
  }
}
