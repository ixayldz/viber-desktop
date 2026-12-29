import { randomBytes } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AntigravityAdapter } from '@viber-desktop/adapter-acp';
import { ClaudeAdapter } from '@viber-desktop/adapter-claude';
import { CodexAdapter } from '@viber-desktop/adapter-codex';
import { MockAdapter } from '@viber-desktop/adapter-mock';
import type { ProviderAdapter } from '@viber-desktop/adapter-sdk';
import { createIdFactory, type IdPrefix } from '@viber-desktop/contracts';
import {
  decideRecoverOnStartup,
  EffectWorker,
  EventStore,
  LiveBus,
  type OrchestratorDeps,
} from '@viber-desktop/core';
import { acquireLease, openDatabase, SqliteCoreStorage, TokenStore } from '@viber-desktop/db';
import pino from 'pino';
import { AdapterHost } from './adapter-host.js';
import { AppRunner } from './app-runner.js';
import { ensureLocalToken } from './auth.js';
import { Automations } from './automations.js';
import { Drafts } from './drafts.js';
import { registerEffectHandlers } from './effects.js';
import { Fallback } from './fallback.js';
import { refreshLauncher } from './memory-connect.js';
import { inboxPath, Memories } from './memory-tools.js';
import { openViberHome, type ViberPaths } from './paths.js';
import { Pipelines } from './pipelines.js';
import { Proofs } from './proof.js';
import { PullWatcher } from './pull-watch.js';
import { RpcRouter } from './rpc-router.js';
import { Sandboxes } from './sandbox.js';
import { createDaemonServer } from './server.js';
import { Tasks } from './tasks.js';
import { Team } from './team.js';
import { Terminals } from './terminals.js';

export interface StartDaemonOptions {
  homeDir?: string;
  host?: string;
  port?: number;
  scenariosDir?: string;
  webDistDir?: string | false;
  adapters?: ProviderAdapter[];
  nativeProviders?: boolean;
  rebuild?: boolean;
  now?: () => number;
}

export interface RunningDaemon {
  paths: ViberPaths;
  host: string;
  port: number;
  wsUrl: string;
  httpUrl: string;
  launchUrl: () => string;
  localToken: string;
  storage: SqliteCoreStorage;
  tokenStore: TokenStore;
  eventStore: EventStore;
  liveBus: LiveBus;
  adapterHost: AdapterHost;
  pulls: PullWatcher;
  stop: () => Promise<void>;
}

export async function startDaemon(options: StartDaemonOptions = {}): Promise<RunningDaemon> {
  const paths = openViberHome(options.homeDir);

  const logger = pino({ level: process.env.LOG_LEVEL ?? 'silent' });
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 7420;
  const now = options.now ?? (() => Date.now());
  const createId = createIdFactory(now);

  const orchestratorDeps: OrchestratorDeps = {
    now,
    createId: <P extends IdPrefix>(prefix: P) => createId(prefix),
  };

  if (host !== '127.0.0.1') throw new Error('Only loopback is supported');
  const release = acquireLease(paths.lockPath + '.sqlite');
  let closeDb: (() => void) | undefined;
  try {
    const openedDb = openDatabase(paths.dbPath);
    closeDb = () => openedDb.close();
    const storage = new SqliteCoreStorage(openedDb.sqlite, openedDb.db);
    const tokenStore = new TokenStore(openedDb.db);
    const localToken = ensureLocalToken(paths, tokenStore);

    if (options.rebuild) storage.rebuildProjections();
    storage.expireAdapterJobs();

    const liveBus = new LiveBus();
    const eventStore = new EventStore(storage, liveBus);
    const adapterHost = new AdapterHost(paths, storage, eventStore, liveBus, orchestratorDeps);

    if (options.adapters && options.adapters.length > 0) {
      for (const adapter of options.adapters) {
        adapterHost.registerAdapter(adapter);
      }
    } else {
      if (options.nativeProviders) {
        adapterHost.registerAdapter(new CodexAdapter());
        adapterHost.registerAdapter(new ClaudeAdapter());
        adapterHost.registerAdapter(new AntigravityAdapter());
      }
      adapterHost.registerAdapter(
        new MockAdapter({
          scenariosDir:
            options.scenariosDir ??
            fileURLToPath(new URL('../../../fixtures/mock-scenarios/', import.meta.url)),
        }),
      );
    }

    // Startup crash recovery (§23): mark any previously active threads/turns as interrupted
    await adapterHost.recoverFolders();
    const recoveryState = adapterHost.buildStateView('*');
    const recoveryDecision = decideRecoverOnStartup(recoveryState, orchestratorDeps);
    await eventStore.commit(recoveryDecision);
    await adapterHost.expirePending();

    const effectWorker = new EffectWorker(storage, eventStore, { now });
    const context = {
      homeDir: paths.homeDir,
      worktreesDir: paths.worktreesDir,
      storage,
      eventStore,
      liveBus,
      adapterHost,
      orchestratorDeps,
    };
    const team = new Team(context);
    adapterHost.team = team;
    const tasks = new Tasks(context);
    adapterHost.tasks = tasks;
    const apps = new AppRunner(storage);
    adapterHost.apps = apps;
    const sandboxes = new Sandboxes(
      storage,
      () => adapterHost.listAdapters().find((a) => a.sandbox)?.sandbox,
      paths.localTokenPath,
      join(paths.runDir, 'sandbox-client.cjs'),
    );
    adapterHost.sandboxes = sandboxes;
    const proofs = new Proofs({ ...context, sandboxes });
    adapterHost.proofs = proofs;
    await proofs.recover();
    const memories = new Memories(context, inboxPath(paths.homeDir));
    adapterHost.memories = memories;
    const drafts = new Drafts(storage, adapterHost, join(paths.runDir, 'draft.json'));
    adapterHost.drafts = drafts;
    void drafts.recover();
    refreshLauncher(paths.homeDir);
    const pipelines = new Pipelines({ ...context, team });
    await pipelines.recover();
    const automations = new Automations(context);
    const fallback = new Fallback(context);
    const pulls = new PullWatcher(context);
    registerEffectHandlers(effectWorker, adapterHost, async (id) => {
      const thread = storage.getThread(id);
      if (thread && (await fallback.next(thread))) return;
      if (thread) {
        void pulls.finished(thread);
        await automations.finished(thread);
      }
      // Still preparing means the daemon is stopping. Startup recovery handles that thread.
      if (thread?.runId && thread.status !== 'preparing') await pipelines.advance(thread);
    });
    const terminals = new Terminals();
    const rpcRouter = new RpcRouter({
      ...context,
      apps,
      terminals,
      automations,
      pipelines,
      team,
      sandboxes,
      proofs,
      memories,
      drafts,
      pulls,
    });

    let launch: { ticket: string; expires: number } | undefined;
    const server = await createDaemonServer({
      redeemLaunch(ticket) {
        if (!launch || launch.ticket !== ticket || launch.expires <= Date.now()) return undefined;
        launch = undefined;
        return localToken;
      },
      host,
      port,
      paths,
      tokenStore,
      rpcRouter,
      toolServers: [team, tasks, apps, sandboxes, proofs, memories],
      sandboxes,
      version: '0.1.4',
      webDistDir: options.webDistDir,
    });

    await server.listen({ host, port });
    const addr = server.server.address();
    const actualPort = typeof addr === 'object' && addr !== null ? addr.port : port;
    team.baseUrl = `http://${host}:${actualPort}`;
    apps.baseUrl = team.baseUrl;
    tasks.baseUrl = team.baseUrl;
    sandboxes.baseUrl = team.baseUrl;
    proofs.baseUrl = team.baseUrl;
    memories.baseUrl = team.baseUrl;
    effectWorker.start();
    automations.start();
    pulls.start();

    writeFileSync(
      paths.lockPath,
      JSON.stringify({ pid: process.pid, host, port: actualPort, startedAt: now() }),
      'utf8',
    );

    let stopped = false;
    const stop = async () => {
      if (stopped) return;
      stopped = true;
      logger.info('Stopping viber-desktop daemon');
      pipelines.stop();
      await automations.stop();
      await pulls.stop();
      terminals.closeAll();
      await apps.stopAll();
      await effectWorker.stop();
      await drafts.close();
      await proofs.stopTeardown();
      await adapterHost.disposeAll();
      await sandboxes.closeAll();
      await effectWorker.join();
      await server.close();
      openedDb.close();
      if (existsSync(paths.lockPath)) {
        rmSync(paths.lockPath, { force: true });
      }
      release();
    };

    return {
      paths,
      host,
      port: actualPort,
      launchUrl() {
        launch = { ticket: randomBytes(32).toString('hex'), expires: Date.now() + 60000 };
        return 'http://127.0.0.1:' + actualPort + '/#launch=' + launch.ticket;
      },
      wsUrl: `ws://${host}:${actualPort}/rpc`,
      httpUrl: `http://${host}:${actualPort}`,
      localToken,
      storage,
      tokenStore,
      eventStore,
      liveBus,
      adapterHost,
      pulls,
      stop,
    };
  } catch (err) {
    closeDb?.();
    release();
    throw err;
  }
}
