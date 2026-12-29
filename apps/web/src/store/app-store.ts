import type {
  ApprovalDecision,
  ApprovalRequest,
  DomainEvent,
  Item,
  ModelInfo,
  Project,
  ProviderId,
  ProviderStatusEntry,
  Run,
  TeamMember,
  Thread,
  Turn,
  UsageWindow,
  UserInput,
} from '@viber-desktop/contracts';
import { LOCAL_LAUNCH_PATH } from '@viber-desktop/contracts';
import { create } from 'zustand';
import { notify } from '../lib/notify';
import { type AccountHistory, trackTurn } from '../lib/pilot';
import {
  DaemonRpcClient,
  type EventNotificationPayload,
  type EventsBatchPayload,
} from '../lib/rpc';

export type SidebarFilter = 'active' | 'waiting' | 'archived';
export type MainView =
  | 'threads'
  | 'board'
  | 'pipelines'
  | 'stats'
  | 'memory'
  | 'permissions'
  | 'setup'
  | 'arena'
  | 'mcp'
  | 'automations';
export type RightTab = 'diff' | 'terminal' | 'preview' | 'plan' | 'info';

interface AppState {
  connected: boolean;
  connecting: boolean;
  authError: string | null;
  token: string;
  scopes: string[];
  headSeq: number;

  runs: Run[];
  projects: Project[];
  threads: Thread[];
  selectedProjectId: string | null;
  selectedThreadId: string | null;
  sidebarFilter: SidebarFilter;
  mainView: MainView;
  rightTab: RightTab;

  turnsByThread: Record<string, Turn[]>;
  itemsByThread: Record<string, Item[]>;
  pendingApprovalsByThread: Record<string, ApprovalRequest[]>;
  queuedByThread: Record<string, UserInput[]>;

  providers: ProviderStatusEntry[];
  modelsByProvider: Record<string, ModelInfo[]>;
  recent: Record<string, AccountHistory>;

  connectWithToken: (token: string) => Promise<void>;
  logout: () => void;
  setSidebarFilter: (filter: SidebarFilter) => void;
  setMainView: (view: MainView) => void;
  setRightTab: (tab: RightTab) => void;
  selectProject: (projectId: string | null) => void;
  selectThread: (threadId: string | null) => Promise<void>;

  addProject: (rootPath: string, name?: string) => Promise<Project>;
  listDirs: (
    path: string,
  ) => Promise<{ path: string; parent: string; dirs: Array<{ name: string; path: string }> }>;
  loadModels: (provider: ProviderId) => Promise<void>;
  startThread: (params: {
    projectId: string;
    provider: ProviderId;
    baseRef?: string;
    reasoningEffort?: Thread['reasoningEffort'];
    workspaceMode?: Thread['workspace']['mode'];
    model?: string;
    policy?: Thread['policy'];
    network?: Thread['network'];
    team?: TeamMember[];
    input: UserInput;
  }) => Promise<Thread>;
  sendTurn: (threadId: string, input: UserInput) => Promise<void>;
  steerOrQueue: (threadId: string, input: UserInput) => Promise<void>;
  interruptTurn: (threadId: string) => Promise<void>;
  respondApproval: (
    approvalId: string,
    decision: ApprovalDecision['decision'],
    extra?: { feedback?: string; answers?: Record<string, string> },
  ) => Promise<void>;
  refreshProviders: () => Promise<void>;
  limits: Partial<Record<ProviderId, UsageWindow[]>>;
  loadLimits: (provider: ProviderId) => Promise<void>;
  applyEvent: (event: DomainEvent) => void;
}

export const rpcClient = new DaemonRpcClient();

function extractInitialToken(): string {
  if (typeof window === 'undefined') return '';
  const hash = window.location.hash;
  const launch = /^#launch=([a-f0-9]{64})$/.exec(hash)?.[1];
  if (launch) {
    window.history.replaceState(null, '', window.location.pathname);
    return 'launch:' + launch;
  }
  const pairMatch = hash.match(/[#&](?:pair|token)=([^&]+)/);
  if (pairMatch?.[1]) {
    const token = decodeURIComponent(pairMatch[1]);
    window.localStorage.setItem('viber-desktop.token', token);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    return token;
  }
  return window.localStorage.getItem('viber-desktop.token') ?? '';
}

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx === -1) return [...list, item];
  const copy = [...list];
  copy[idx] = item;
  return copy;
}

export const useAppStore = create<AppState>((set, get) => {
  rpcClient.onClosed = () => {
    const state = get();
    if (state.connected && state.token) {
      set({ connected: false, authError: 'Disconnected' });
    }
  };
  rpcClient.onNotification((method, params) => {
    const events =
      method === 'event'
        ? [(params as EventNotificationPayload).event]
        : method === 'events.batch'
          ? (params as EventsBatchPayload).events
          : [];
    for (const event of events) {
      get().applyEvent(event);
      // An answer changes what is left of the subscription.
      if (
        event.type === 'thread.statusChanged' &&
        ['idle', 'error'].includes(event.payload.status)
      ) {
        const provider = get().threads.find((t) => t.id === event.payload.threadId)?.provider;
        if (provider && provider !== 'mock') void get().loadLimits(provider);
      }
      notify(
        event,
        () => get().threads,
        (id) => void get().selectThread(id),
      );
    }
  });

  return {
    connected: false,
    connecting: false,
    authError: null,
    token: extractInitialToken(),
    scopes: [],
    headSeq: 0,

    runs: [],
    projects: [],
    recent: {},
    threads: [],
    selectedProjectId: null,
    selectedThreadId: null,
    sidebarFilter: 'active',
    mainView: 'threads',
    rightTab: 'diff',

    turnsByThread: {},
    itemsByThread: {},
    pendingApprovalsByThread: {},
    queuedByThread: {},

    providers: [],
    modelsByProvider: {},

    connectWithToken: async (token: string) => {
      let trimmed = token.trim();
      if (!trimmed) {
        set({ authError: 'Token required' });
        return;
      }
      if (get().connecting) return;
      set({ connecting: true, authError: null });
      try {
        if (trimmed.startsWith('launch:')) {
          const response = await fetch(LOCAL_LAUNCH_PATH, {
            method: 'POST',
            body: trimmed.slice(7),
            cache: 'no-store',
          });
          if (!response.ok) throw Error('Launch expired');
          trimmed = (await response.json()).token;
        }
        const hello = await rpcClient.connect(trimmed);
        window.localStorage.setItem('viber-desktop.token', trimmed);

        const { runs, projects, threads, headSeq, pending } = await rpcClient.call<{
          runs: Run[];
          projects: Project[];
          threads: Thread[];
          headSeq: number;
          pending: ApprovalRequest[];
        }>('state.snapshot');
        const pendingApprovalsByThread: Record<string, ApprovalRequest[]> = {};
        for (const req of pending) {
          pendingApprovalsByThread[req.threadId] ??= [];
          pendingApprovalsByThread[req.threadId]?.push(req);
        }
        set({
          runs,
          projects,
          threads,
          headSeq,
          pendingApprovalsByThread,
          recent: {},
          itemsByThread: {},
          turnsByThread: {},
          queuedByThread: {},
        });
        const sub = await rpcClient.call<{ subscriptionId: string; headSeq: number }>(
          'events.subscribe',
          { streams: '*', fromSeq: headSeq },
        );

        const firstProjectId =
          projects.find((p) => p.id === get().selectedProjectId)?.id ?? projects[0]?.id ?? null;
        set({
          connected: true,
          connecting: false,
          token: trimmed,
          scopes: hello.scopes,
          headSeq: Math.max(get().headSeq, sub.headSeq),
          selectedProjectId: firstProjectId,
        });

        if (get().selectedThreadId) await get().selectThread(get().selectedThreadId);
        void get()
          .refreshProviders()
          .catch(() =>
            setTimeout(
              () =>
                void get()
                  .refreshProviders()
                  .catch(() => {}),
              3000,
            ),
          );
      } catch (err) {
        set({
          connected: false,
          connecting: false,
          authError: err instanceof Error ? err.message : 'Connection error',
        });
      }
    },

    logout: () => {
      rpcClient.disconnect();
      window.localStorage.removeItem('viber-desktop.token');
      set({ connected: false, token: '', scopes: [] });
    },

    setSidebarFilter: (sidebarFilter) => set({ sidebarFilter }),
    setMainView: (mainView) => set({ mainView }),
    setRightTab: (rightTab) => set({ rightTab }),
    selectProject: (selectedProjectId) => set({ selectedProjectId, selectedThreadId: null }),

    selectThread: async (threadId) => {
      const target = get().threads.find((th) => th.id === threadId);
      set({
        selectedThreadId: threadId,
        mainView: 'threads',
        selectedProjectId: target?.projectId ?? get().selectedProjectId,
      });
      if (!threadId) return;
      const detail = await rpcClient.call<{
        thread: Thread;
        turns: Turn[];
        items: Item[];
        pendingApprovals: ApprovalRequest[];
        queued: UserInput[];
      }>('thread.get', { threadId });

      set((state) => ({
        threads: upsertById(state.threads, detail.thread),
        selectedProjectId:
          state.selectedThreadId === threadId ? detail.thread.projectId : state.selectedProjectId,
        turnsByThread: { ...state.turnsByThread, [threadId]: detail.turns },
        itemsByThread: { ...state.itemsByThread, [threadId]: detail.items },
        pendingApprovalsByThread: {
          ...state.pendingApprovalsByThread,
          [threadId]: detail.pendingApprovals,
        },
        queuedByThread: { ...state.queuedByThread, [threadId]: detail.queued },
      }));
    },

    addProject: async (rootPath, name) => {
      const project = await rpcClient.call<Project>('project.add', {
        rootPath,
        ...(name ? { name } : {}),
      });
      set((state) => ({
        projects: upsertById(state.projects, project),
        selectedProjectId: project.id,
        selectedThreadId: null,
        mainView: 'threads',
        sidebarFilter: 'active',
      }));
      return project;
    },

    listDirs: async (path) => {
      return await rpcClient.call('fs.listDirs', { path });
    },

    loadModels: async (provider) => {
      const models = await rpcClient.call<ModelInfo[]>('provider.models', {
        provider,
      });
      set((state) => ({
        modelsByProvider: { ...state.modelsByProvider, [provider]: models },
      }));
    },

    startThread: async (params) => {
      const thread = await rpcClient.call<Thread>('thread.start', {
        ...params,
        workspaceMode: params.workspaceMode,
      });
      set((state) => ({
        threads: upsertById(state.threads, thread),
        selectedThreadId: thread.id,
      }));
      await get().selectThread(thread.id);
      return thread;
    },

    sendTurn: async (threadId, input) => {
      await rpcClient.call('turn.start', { threadId, input });
    },

    steerOrQueue: async (threadId, input) => {
      await rpcClient.call('turn.steer', { threadId, input });
    },

    interruptTurn: async (threadId) => {
      await rpcClient.call('turn.interrupt', { threadId });
    },

    respondApproval: async (approvalId, decision, extra) => {
      await rpcClient.call('approval.respond', { approvalId, decision, ...extra });
    },
    refreshProviders: async () => {
      const providers = await rpcClient.call<ProviderStatusEntry[]>('provider.status');
      set({ providers, modelsByProvider: {} });
      for (const p of providers)
        if (p.authenticated && p.provider !== 'mock') void get().loadLimits(p.provider);
    },

    limits: {},
    loadLimits: async (provider) => {
      const windows = await rpcClient
        .call<UsageWindow[]>('provider.limits', { provider })
        .catch(() => undefined);
      if (windows) set((s) => ({ limits: { ...s.limits, [provider]: windows } }));
    },

    applyEvent: (event) => {
      if (event.type === 'turn.completed') {
        const thread = get().threads.find((t) => t.id === event.payload.threadId);
        if (thread && event.seq > get().headSeq) {
          const provider = thread.provider;
          const recent = get().recent;
          const entry = trackTurn(event.payload, provider, event.seq, recent[provider]);
          set({ recent: { ...recent, [provider]: entry } });
        }
      }
      set((state) => {
        const nextHeadSeq = Math.max(state.headSeq, event.seq);
        switch (event.type) {
          case 'run.updated':
            return { headSeq: nextHeadSeq, runs: upsertById(state.runs, event.payload) };
          case 'project.added':
          case 'project.updated':
            return {
              headSeq: nextHeadSeq,
              projects: upsertById(state.projects, event.payload),
            };
          case 'project.archived':
            return {
              headSeq: nextHeadSeq,
              projects: state.projects.filter((p) => p.id !== event.payload.projectId),
            };
          case 'thread.created':
          case 'thread.updated':
            return {
              headSeq: nextHeadSeq,
              threads: upsertById(state.threads, event.payload),
            };
          case 'thread.sessionBound':
            return {
              headSeq: nextHeadSeq,
              threads: state.threads.map((t) =>
                t.id === event.payload.threadId
                  ? { ...t, providerSessionId: event.payload.providerSessionId }
                  : t,
              ),
            };
          case 'thread.statusChanged':
            return {
              headSeq: nextHeadSeq,
              threads: state.threads.map((t) =>
                t.id === event.payload.threadId
                  ? { ...t, status: event.payload.status, updatedAt: event.ts }
                  : t,
              ),
            };
          case 'turn.started':
          case 'turn.completed': {
            const existing = state.turnsByThread[event.payload.threadId] ?? [];
            return {
              headSeq: nextHeadSeq,
              turnsByThread: {
                ...state.turnsByThread,
                [event.payload.threadId]: upsertById(existing, event.payload),
              },
            };
          }
          case 'item.started':
          case 'item.completed': {
            const existing = state.itemsByThread[event.payload.threadId] ?? [];
            return {
              headSeq: nextHeadSeq,
              itemsByThread: {
                ...state.itemsByThread,
                [event.payload.threadId]: upsertById(existing, event.payload),
              },
            };
          }
          case 'item.snapshot': {
            const item = event.payload.item;
            const existing = state.itemsByThread[item.threadId] ?? [];
            return {
              headSeq: nextHeadSeq,
              itemsByThread: {
                ...state.itemsByThread,
                [item.threadId]: upsertById(existing, item),
              },
            };
          }
          case 'item.delta': {
            const { threadId, itemId, field, append } = event.payload;
            const existing = state.itemsByThread[threadId] ?? [];
            const nextItems = existing.map((item) => {
              if (item.id !== itemId) return item;
              if (field === 'text' && 'text' in item && typeof item.text === 'string') {
                return { ...item, text: item.text + append };
              }
              if (field === 'output' && item.type === 'command') {
                return { ...item, output: item.output + append };
              }
              return item;
            });
            return {
              headSeq: nextHeadSeq,
              itemsByThread: {
                ...state.itemsByThread,
                [threadId]: nextItems,
              },
            };
          }
          case 'approval.requested': {
            const existing = state.pendingApprovalsByThread[event.payload.threadId] ?? [];
            return {
              headSeq: nextHeadSeq,
              pendingApprovalsByThread: {
                ...state.pendingApprovalsByThread,
                [event.payload.threadId]: upsertById(existing, event.payload),
              },
            };
          }
          case 'approval.resolved': {
            const existing = state.pendingApprovalsByThread[event.payload.threadId] ?? [];
            return {
              headSeq: nextHeadSeq,
              pendingApprovalsByThread: {
                ...state.pendingApprovalsByThread,
                [event.payload.threadId]: existing.filter((a) => a.id !== event.payload.approvalId),
              },
            };
          }
          case 'usage.updated': {
            return {
              headSeq: nextHeadSeq,
              threads: state.threads.map((t) =>
                t.id === event.payload.threadId ? { ...t, usage: event.payload.cumulative } : t,
              ),
            };
          }
          case 'queue.updated': {
            return {
              headSeq: nextHeadSeq,
              queuedByThread: {
                ...state.queuedByThread,
                [event.payload.threadId]: event.payload.queued,
              },
            };
          }
          default:
            return { headSeq: nextHeadSeq };
        }
      });
    },
  };
});
