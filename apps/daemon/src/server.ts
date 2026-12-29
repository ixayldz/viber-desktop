import { createWriteStream, existsSync, readFileSync, rmSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import {
  createPrefixedId,
  HelloParamsSchema,
  JsonRpcRequestSchema,
  LOCAL_LAUNCH_PATH,
  toJsonRpcError,
  ViberError,
} from '@viber-desktop/contracts';
import type { TokenStore } from '@viber-desktop/db';
import Fastify, { type FastifyInstance } from 'fastify';
import { AuthRateLimiter, extractBearerToken } from './auth.js';
import type { ViberPaths } from './paths.js';
import type { RpcClientContext, RpcRouter } from './rpc-router.js';
import { SANDBOX_PATH, type Sandboxes } from './sandbox.js';
import { answerMcp, type ToolServer } from './tool-server.js';

export interface HttpServerOptions {
  host?: string;
  port?: number;
  paths: ViberPaths;
  tokenStore: TokenStore;
  rpcRouter: RpcRouter;
  toolServers: ToolServer[];
  sandboxes: Sandboxes;
  version: string;
  webDistDir?: string | false;
  redeemLaunch?: (ticket: string) => string | undefined;
}

export function resolveDefaultWebDistDir(): string | null {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const candidates = [resolve(here, '..', '..', 'web', 'dist'), resolve(here, '..', 'web')];
  for (const c of candidates) {
    if (existsSync(join(c, 'index.html'))) {
      return c;
    }
  }
  return null;
}

export async function createDaemonServer(options: HttpServerOptions): Promise<FastifyInstance> {
  // By the time the server closes, all work has ended. Without this, closing waits for an answer that
  // is still being written, and then for its kept-alive connection to time out after 72 seconds.
  const app = Fastify({ logger: false, forceCloseConnections: true });
  const rateLimiter = new AuthRateLimiter(10);

  await app.register(fastifyWebsocket);
  await app.register(fastifyMultipart, {
    limits: {
      fileSize: 20 * 1024 * 1024, // 20 MB per §9.1
    },
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src http://localhost:* http://127.0.0.1:*; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self';",
    );
    return payload;
  });

  app.post(LOCAL_LAUNCH_PATH, { bodyLimit: 256 }, async (request, reply) => {
    const expected = 'http://127.0.0.1:' + request.raw.socket.localPort;
    reply.header('Cache-Control', 'no-store');
    if (
      request.headers.origin !== expected ||
      request.headers.host !== expected.slice(7) ||
      typeof request.body !== 'string'
    )
      return reply.code(403).send({ error: 'Invalid origin' });
    const token = options.redeemLaunch?.(request.body);
    if (!token) return reply.code(403).send({ error: 'Invalid or expired launch' });
    return { token };
  });
  app.get('/api/health', async () => {
    return { ok: true, version: options.version };
  });

  const authenticateHttp = (authHeader: string | string[] | undefined, ip: string) => {
    rateLimiter.checkAllowed(ip);
    const token = extractBearerToken(authHeader);
    if (!token) {
      rateLimiter.recordFailure(ip);
      throw new ViberError('UNAUTHORIZED', 'Missing bearer token');
    }
    const verified = options.tokenStore.verifyToken(token);
    if (!verified) {
      rateLimiter.recordFailure(ip);
      throw new ViberError('UNAUTHORIZED', 'Invalid token');
    }
    rateLimiter.reset(ip);
    return verified;
  };

  app.post('/api/uploads', async (request, reply) => {
    try {
      authenticateHttp(request.headers.authorization, request.ip);
      const data = await request.file();
      if (!data) {
        return reply.code(400).send({ error: 'Missing file' });
      }
      const uploadId = createPrefixedId('upl');
      const ext = extname(data.filename || '.bin').slice(0, 16);
      const storedName = `${uploadId}${ext}`;
      const targetPath = join(options.paths.uploadsDir, storedName);
      await pipeline(data.file, createWriteStream(targetPath));
      // The limit cuts the stream. Half a file must not reach the model as if it were whole.
      if (data.file.truncated) {
        rmSync(targetPath, { force: true });
        return reply.code(413).send({ error: 'File too large' });
      }
      const metaPath = join(options.paths.uploadsDir, `${uploadId}.json`);
      const { writeFileSync, statSync } = await import('node:fs');
      const size = statSync(targetPath).size;
      writeFileSync(
        metaPath,
        JSON.stringify({
          uploadId,
          storedName,
          filename: data.filename,
          mime: data.mimetype,
          size,
        }),
        'utf8',
      );
      return { uploadId, filename: data.filename, mime: data.mimetype, size };
    } catch (err) {
      if (err instanceof ViberError && err.code === 'UNAUTHORIZED') {
        return reply.code(401).send({ error: err.message });
      }
      return reply.code(500).send({ error: 'Upload failed' });
    }
  });

  app.get<{ Params: { id: string } }>('/api/uploads/:id', async (request, reply) => {
    try {
      authenticateHttp(request.headers.authorization, request.ip);
      const id = request.params.id;
      const metaPath = join(options.paths.uploadsDir, `${id}.json`);
      if (!existsSync(metaPath)) {
        return reply.code(404).send({ error: 'Not found' });
      }
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as {
        storedName: string;
        mime: string;
      };
      const filePath = join(options.paths.uploadsDir, meta.storedName);
      if (!existsSync(filePath)) {
        return reply.code(404).send({ error: 'Not found' });
      }
      reply.type(meta.mime);
      return readFileSync(filePath);
    } catch (err) {
      if (err instanceof ViberError && err.code === 'UNAUTHORIZED') {
        return reply.code(401).send({ error: err.message });
      }
      return reply.code(500).send({ error: 'Failed to read upload' });
    }
  });

  // Tools for models. Only the CLI process of a running task holds a valid key.
  for (const tools of options.toolServers) {
    app.post(tools.path, async (request, reply) => {
      const key = extractBearerToken(request.headers.authorization);
      const caller = tools.caller(key);
      const method = (request.body as { method?: unknown } | null)?.method;
      // A warming model can negotiate the protocol but cannot execute a tool.
      const discovery =
        typeof method === 'string' &&
        ['initialize', 'notifications/initialized', 'tools/list', 'ping'].includes(method);
      if (!caller && (!discovery || !tools.knows(key)))
        return reply.code(401).send({ error: 'Unauthorized' });
      const abort = new AbortController();
      reply.raw.once('close', () => abort.abort());
      const answer = answerMcp(tools, caller, request.body, abort.signal);
      if (method !== 'tools/call' || !request.headers.accept?.includes('text/event-stream')) {
        const result = await answer;
        return result ? reply.send(result) : reply.code(202).send();
      }
      // Waiting for a worker takes minutes. Comments keep the connection from looking dead.
      reply.hijack();
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
      });
      reply.raw.write(': working\n\n');
      const ping = setInterval(() => reply.raw.write(': working\n\n'), 15000);
      try {
        reply.raw.write(`event: message\ndata: ${JSON.stringify(await answer)}\n\n`);
      } finally {
        clearInterval(ping);
        reply.raw.end();
      }
    });
    app.route({
      method: ['GET', 'DELETE'],
      url: tools.path,
      handler: async (_request, reply) => reply.code(405).send(),
    });
  }

  // The shell of a CLI asks for the approved command to be run in the sandbox.
  app.post(SANDBOX_PATH, { bodyLimit: 256 }, async (request, reply) => {
    const job = await options.sandboxes.redeem(extractBearerToken(request.headers.authorization));
    if (!job) return reply.code(401).send({ error: 'Unauthorized' });
    const abort = new AbortController();
    // The CLI ends this connection when its time limit is reached or the person stops the turn.
    reply.raw.once('close', () => abort.abort());
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'application/x-ndjson',
      'Cache-Control': 'no-store',
    });
    reply.raw.flushHeaders();
    const say = (message: object) => reply.raw.write(`${JSON.stringify(message)}\n`);
    const exit = await job.sandbox.run(job.command, (output) => say({ output }), abort.signal);
    say({ exit: exit ?? null });
    reply.raw.end();
  });

  app.get('/rpc', { websocket: true }, (socket, request) => {
    const ip = request.ip;
    const headerToken = extractBearerToken(request.headers.authorization);
    let initialAuth = null;

    if (headerToken) {
      try {
        rateLimiter.checkAllowed(ip);
        initialAuth = options.tokenStore.verifyToken(headerToken);
        if (!initialAuth) {
          rateLimiter.recordFailure(ip);
          socket.close(4401, 'Unauthorized');
          return;
        }
        rateLimiter.reset(ip);
      } catch {
        socket.close(4401, 'Unauthorized');
        return;
      }
    }

    const client: RpcClientContext = {
      auth: initialAuth,
      subscriptions: new Map(),
      sendNotification: (method, params) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(
            JSON.stringify({
              jsonrpc: '2.0',
              method,
              params,
            }),
          );
        }
      },
    };

    const sendResponse = (id: string | number, result: unknown) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify({ jsonrpc: '2.0', id, result }));
      }
    };

    const sendError = (id: string | number | null, err: unknown) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            error: toJsonRpcError(err),
          }),
        );
      }
    };

    socket.on('message', async (rawData) => {
      let reqId: string | number | null = null;
      try {
        const text =
          typeof rawData === 'string'
            ? rawData
            : Array.isArray(rawData)
              ? Buffer.concat(rawData).toString('utf8')
              : rawData.toString('utf8');
        const parsedJson = JSON.parse(text) as unknown;
        const parsedReq = JsonRpcRequestSchema.safeParse(parsedJson);
        if (!parsedReq.success) {
          throw new ViberError('VALIDATION', 'Invalid JSON-RPC 2.0 request', {
            issues: parsedReq.error.issues,
          });
        }

        const req = parsedReq.data;
        reqId = req.id;

        if (req.method === 'hello') {
          const helloParsed = HelloParamsSchema.safeParse(req.params ?? {});
          if (!helloParsed.success) {
            throw new ViberError('VALIDATION', 'Invalid hello params', {
              issues: helloParsed.error.issues,
            });
          }

          if (!client.auth) {
            rateLimiter.checkAllowed(ip);
            const rawToken = helloParsed.data.token;
            if (!rawToken) {
              rateLimiter.recordFailure(ip);
              throw new ViberError('UNAUTHORIZED', 'Token required');
            }
            const verified = options.tokenStore.verifyToken(rawToken);
            if (!verified) {
              rateLimiter.recordFailure(ip);
              throw new ViberError('UNAUTHORIZED', 'Invalid token');
            }
            rateLimiter.reset(ip);
            client.auth = verified;
          }

          sendResponse(req.id, {
            serverVersion: options.version,
            scopes: client.auth.scopes,
            capabilities: { protocolVersion: 1 },
          });
          return;
        }

        if (!client.auth) {
          throw new ViberError('UNAUTHORIZED', 'Send hello with valid token first');
        }

        const result = await options.rpcRouter.dispatch(client, req.method, req.params);
        sendResponse(req.id, result);
      } catch (err) {
        sendError(reqId, err);
      }
    });

    socket.on('close', () => {
      for (const cleanup of client.subscriptions.values()) {
        cleanup();
      }
      client.subscriptions.clear();
    });
  });

  const webRoot = options.webDistDir ?? resolveDefaultWebDistDir();
  if (webRoot && existsSync(webRoot)) {
    await app.register(fastifyStatic, {
      root: webRoot,
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler(async (_request, reply) => {
      return reply.sendFile('index.html');
    });
  }

  return app;
}
