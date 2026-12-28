export * from './adapter-host.js';
export * from './auth.js';
export * from './daemon.js';
export * from './effects.js';
export * from './paths.js';
export * from './rpc-router.js';
export * from './server.js';

import { fileURLToPath } from 'node:url';
import { startDaemon } from './daemon.js';

const isDirectRun =
  process.argv[1] !== undefined && process.argv[1] === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const portArgIdx = process.argv.indexOf('--port');
  const port =
    portArgIdx >= 0 && process.argv[portArgIdx + 1]
      ? Number.parseInt(process.argv[portArgIdx + 1] ?? '7420', 10)
      : 7420;

  const running = await startDaemon({
    port,
    nativeProviders: true,
    webDistDir: process.argv.includes('--web') ? undefined : false,
    rebuild: process.argv.includes('--rebuild'),
  });
  console.log(`viber-desktop daemon listening on ${running.httpUrl}`);

  const shutdown = async () => {
    await running.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}
