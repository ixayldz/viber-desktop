import { homedir } from 'node:os';
import {
  type AdapterApprovalRequest,
  type AdapterSink,
  type EffectivePolicy,
  list,
  type McpServerConfig,
  NativeAdapter,
  NativeSession,
  type Obj,
  obj,
  openWindows,
  type PlanStep,
  type ProviderCommand,
  probe,
  type ResolvedInput,
  readForm,
  refusalNote,
  registerTools,
  type SessionOptions,
  str,
  toolImages,
  type Wire,
} from '@viber-desktop/adapter-sdk';
import {
  COMMAND_TEXT,
  createPrefixedId,
  type ItemBody,
  QUOTA_EXHAUSTED,
  ReasoningEffortSchema,
  type UsageWindow,
} from '@viber-desktop/contracts';
import { CodexSandbox } from './sandbox.js';
import { shellScript } from './shell.js';

export { CodexSandbox, connect, gitBash } from './sandbox.js';
export { runner } from './sandbox-runner.js';
export { shellScript };

export function codexPolicy(p: EffectivePolicy) {
  const writable = !p.readOnly && (p.mode === 'auto_edits' || p.mode === 'auto');
  // Commands run without a question here, so automatic mode leaves the internet to a request.
  const networkAccess = !p.readOnly && p.network === 'on' && p.mode !== 'auto';
  return {
    sandbox: writable ? 'workspace-write' : 'read-only',
    approvalPolicy: p.readOnly ? 'never' : 'on-request',
    sandboxPolicy: writable
      ? {
          type: 'workspaceWrite',
          networkAccess,
          writableRoots: [p.workspacePath],
          excludeTmpdirEnvVar: true,
          excludeSlashTmp: true,
        }
      : { type: 'readOnly', networkAccess },
  };
}

export function codexServers(servers: McpServerConfig[]) {
  return Object.fromEntries(
    servers.map((s) => [
      s.name,
      'url' in s
        ? {
            url: s.url,
            http_headers: s.headers ?? {},
            ...(s.timeoutMs ? { tool_timeout_sec: s.timeoutMs / 1000 } : {}),
          }
        : { command: s.command, args: s.args ?? [], env: s.env ?? {} },
    ]),
  );
}
const stepStatus: Record<string, PlanStep['status']> = {
  completed: 'done',
  inProgress: 'in_progress',
};
export function codexItem(item: Obj): ItemBody | undefined {
  switch (item.type) {
    case 'agentMessage':
      return { type: 'agent_message', text: str(item.text) };
    case 'reasoning':
      return { type: 'reasoning', text: list(item.summary).map(str).join('\n') };
    case 'commandExecution':
      return {
        type: 'command',
        command: shellScript(str(item.command)),
        cwd: str(item.cwd),
        output: str(item.aggregatedOutput),
        exitCode: typeof item.exitCode === 'number' ? item.exitCode : undefined,
      };
    case 'fileChange':
      return {
        type: 'file_change',
        changes: list(item.changes).map((c) => {
          const path = str(obj(c).path),
            kind = obj(obj(c).kind);
          if (kind.move_path) return { path: str(kind.move_path), from: path, kind: 'rename' };
          return {
            path,
            kind: kind.type === 'add' || kind.type === 'delete' ? kind.type : 'modify',
          };
        }),
      };
    case 'webSearch':
      return { type: 'web_search', query: str(item.query) };
    case 'mcpToolCall':
      return {
        type: 'tool_call',
        server: str(item.server),
        tool: str(item.tool),
        input: item.arguments,
        ...(item.result
          ? {
              output: list(obj(item.result).content)
                .map((c) => str(obj(c).text))
                .join('\n')
                .slice(0, 8000),
            }
          : {}),
        readOnly: item.readOnlyHint === true,
      };
    case 'collabAgentToolCall':
      return item.tool === 'spawnAgent'
        ? { type: 'subagent', description: str(item.prompt).slice(0, 300) || 'Codex' }
        : undefined;
    case 'imageView':
      return { type: 'tool_call', tool: 'view_image', input: { path: item.path }, readOnly: true };
    case 'contextCompaction':
      return { type: 'notice', level: 'info', text: 'Konuşma bağlamı özetlendi.' };
    default:
      return undefined;
  }
}
function visibleModels(data: unknown) {
  return list(data)
    .map(obj)
    .filter((m) => m.hidden !== true && (str(m.model) || str(m.id)))
    .sort((a, b) => Number(b.isDefault === true) - Number(a.isDefault === true));
}
const text = (value: string) => ({ type: 'text', text: value, text_elements: [] });
function codexInput(input: ResolvedInput, skills: Obj[] = []) {
  const name = COMMAND_TEXT.exec(input.text)?.[1];
  const skill = skills.find((s) => s.name === name);
  return [
    ...input.imagePaths.map((path) => ({ type: 'localImage', path })),
    ...(input.preface ? [text(input.preface)] : []),
    // Codex marks a skill with a dollar sign.
    text(skill ? input.text.replace('/', '$') : input.text),
    ...(skill ? [{ type: 'skill', name, path: str(skill.path) }] : []),
  ];
}
async function codexSkills(wire: Wire, cwd: string) {
  const found = await wire.call('skills/list', { cwds: [cwd] });
  return list(found.data)
    .flatMap((entry) => list(obj(entry).skills))
    .map(obj)
    .filter((s) => s.enabled !== false && str(s.name));
}
class CodexSession extends NativeSession {
  private chosen?: string;
  private turn = '';
  private readonly ids = new Map<string, string>();
  private readonly edits = new Map<string, string[]>();
  async steer(input: ResolvedInput) {
    if (!this.wire || !this.turn) throw new Error('No active turn');
    await this.wire.call('turn/steer', {
      threadId: this.providerSessionId,
      expectedTurnId: this.turn,
      input: codexInput(input),
    });
  }
  // Codex only learns that a step was refused. The reason follows as a message to the running turn.
  private async approve(request: AdapterApprovalRequest) {
    const decision = await this.sink.requestApproval(request);
    const note = refusalNote(request, decision);
    if (note && this.wire && this.turn)
      await this.wire
        .call('turn/steer', {
          threadId: this.providerSessionId,
          expectedTurnId: this.turn,
          input: [{ type: 'text', text: note }],
        })
        .catch(() => {});
    return decision;
  }
  // Requests other than commands and file edits. Undefined means the method is unknown.
  private async ask(method: string, p: Obj, ref: unknown): Promise<Obj | undefined> {
    const base = {
      options: ['allow_once', 'allow_session', 'deny'] as AdapterApprovalRequest['options'],
      providerRef: ref,
    };
    if (method === 'item/tool/requestUserInput') {
      const questions = list(p.questions).map(obj);
      // Answers are part of the saved conversation, which is no place for a password.
      if (questions.some((q) => q.isSecret === true)) return { answers: {} };
      const decision = await this.sink.requestApproval({
        ...base,
        kind: 'question',
        summary: str(questions[0]?.question) || 'Codex',
        input: {
          questions: questions.map((q) => ({
            question: q.question,
            header: q.header,
            options: list(q.options),
          })),
        },
        options: ['allow_once', 'deny'],
      });
      const answers = questions.map((q) => {
        const answer = decision.answers?.[str(q.question)];
        return [str(q.id), { answers: answer ? [answer] : [] }];
      });
      return { answers: Object.fromEntries(answers) };
    }
    if (method === 'mcpServer/elicitation/request') {
      const meta = obj(p._meta),
        server = str(p.serverName);
      if (meta.codex_approval_kind !== 'mcp_tool_call') {
        const form = readForm(p.requestedSchema);
        if (!this.opts.interactive || p.mode === 'url' || !form.questions.length)
          return { action: 'decline', content: null };
        const decision = await this.sink.requestApproval({
          ...base,
          kind: 'question',
          summary: `${server}: ${str(p.message)}`,
          input: { questions: form.questions },
          options: ['allow_once', 'deny'],
        });
        return decision.decision === 'deny'
          ? { action: 'decline', content: null }
          : { action: 'accept', content: form.content(decision.answers) };
      }
      // Codex names the tool only inside its question. The permission rules need the bare name.
      const asked = /\brun tool "([^"]+)"/.exec(str(p.message))?.[1];
      const tool = str(meta.tool_name) || asked || str(meta.tool_title) || str(p.message);
      const decision = await this.approve({
        ...base,
        kind: 'mcp_tool',
        tool: `mcp__${server}__${tool}`,
        summary: str(p.message) || `${server} · ${tool}`,
        input: meta.tool_params,
      });
      const accept = decision.decision !== 'deny';
      return { action: accept ? 'accept' : 'decline', content: accept ? {} : null };
    }
    return undefined;
  }
  protected async receive(msg: Obj) {
    const { wire, ids, edits } = this;
    if (!wire) return;
    const p = obj(msg.params),
      method = str(msg.method),
      item = obj(p.item);
    if (msg.id !== undefined) {
      const cmd = method === 'item/commandExecution/requestApproval';
      if (!cmd && method !== 'item/fileChange/requestApproval') {
        const result = await this.ask(method, p, msg.id);
        wire.write(
          result
            ? { id: msg.id, result }
            : { id: msg.id, error: { code: -32601, message: 'Unsupported request' } },
        );
        return;
      }
      // Typing into a running command is not the same as starting it. No saved rule covers it.
      const command = (p.kind === 'writeStdin' ? '[stdin] ' : '') + shellScript(str(p.command));
      const paths = cmd ? undefined : edits.get(str(p.itemId));
      const decision =
        this.policy.readOnly || (p.networkApprovalContext && this.policy.network === 'off')
          ? 'deny'
          : (
              await this.approve({
                kind: cmd ? 'command' : 'file_write',
                summary: str(p.reason) || command || str(p.grantRoot) || method,
                command: command || undefined,
                cwd: str(p.cwd),
                ...(paths?.length ? { paths } : {}),
                options: ['allow_once', 'allow_session', 'deny'],
                providerRef: msg.id,
              })
            ).decision;
      wire.write({
        id: msg.id,
        // Viber Desktop remembers session approvals. Codex keeps asking for every call.
        result: { decision: decision === 'deny' ? 'decline' : 'accept' },
      });
      return;
    }
    if (method === 'turn/started') this.turn = str(obj(p.turn).id);
    if (method === 'turn/plan/updated')
      this.sink.emit({
        type: 'plan',
        steps: list(p.plan)
          .map(obj)
          .map((s) => ({ text: str(s.step), status: stepStatus[str(s.status)] ?? 'pending' })),
      });
    if (method === 'item/started' || method === 'item/completed') {
      if (item.type === 'fileChange')
        edits.set(
          str(item.id),
          list(item.changes).map((c) => str(obj(c).path)),
        );
      const body = codexItem(item);
      if (!body) return;
      const key = str(item.id),
        itemId = ids.get(key) ?? createPrefixedId('itm');
      ids.set(key, itemId);
      this.sink.emit(
        method === 'item/started'
          ? { type: 'itemStarted', itemId, body }
          : {
              type: 'itemCompleted',
              itemId,
              body,
              images: toolImages(obj(item.result).content),
              status: item.status === 'failed' ? 'failed' : 'completed',
            },
      );
    } else if (
      method === 'item/agentMessage/delta' ||
      method === 'item/reasoning/summaryTextDelta' ||
      method === 'item/commandExecution/outputDelta'
    ) {
      const itemId = ids.get(str(p.itemId));
      if (itemId)
        this.sink.emit({
          type: 'itemDelta',
          itemId,
          field: method.includes('commandExecution') ? 'output' : 'text',
          append: str(p.delta),
        });
    } else if (method === 'thread/tokenUsage/updated') {
      const u = obj(obj(p.tokenUsage).last);
      this.usage = {
        inputTokens: Number(u.inputTokens ?? 0),
        outputTokens: Number(u.outputTokens ?? 0),
        cachedTokens: Number(u.cachedInputTokens ?? 0),
      };
      const size = Number(obj(p.tokenUsage).modelContextWindow ?? 0);
      if (size > 0)
        this.usage.contextPercent = Math.min(100, (Number(u.totalTokens ?? 0) / size) * 100);
    } else if (method === 'turn/completed') {
      const turn = obj(p.turn);
      if (turn.status === 'failed' && obj(turn.error).codexErrorInfo === 'usageLimitExceeded')
        return this.complete(QUOTA_EXHAUSTED);
      if (turn.status === 'interrupted') await this.interrupt();
      else
        this.complete(
          turn.status === 'completed'
            ? undefined
            : str(obj(turn.error).message) || 'Codex turn failed',
        );
    }
  }
  protected async open() {
    const wire = this.connect('codex', ['app-server']);
    await wire.call('initialize', { clientInfo: { name: 'viber-desktop', version: '0.1.3' } });
    wire.write({ method: 'initialized' });
    const account = await wire.call('account/read', { refreshToken: false });
    if (obj(account.account).type !== 'chatgpt')
      throw new Error('ChatGPT session required. Run codex login');
    const { sandbox, approvalPolicy } = codexPolicy(this.policy);
    const id = this.providerSessionId;
    // A user's global CLI model can be unavailable to their current ChatGPT account.
    if (!this.opts.model && !this.chosen) {
      const catalog = await wire.call('model/list', { limit: 100 });
      const first = visibleModels(catalog.data)[0];
      if (first) this.chosen = str(first.model) || str(first.id);
    }
    const model = this.opts.model ?? this.chosen;
    const result = await wire.call(id ? 'thread/resume' : 'thread/start', {
      ...(id ? { threadId: id } : {}),
      cwd: this.opts.cwd,
      model,
      developerInstructions: this.opts.systemPromptAppend,
      sandbox,
      approvalPolicy,
      config: {
        // A cached search reads OpenAI's index only. Live pages need the network setting.
        web_search: this.opts.interactive
          ? this.policy.network === 'on'
            ? 'live'
            : 'cached'
          : 'disabled',
        // Notes written for Claude count too when the project has no AGENTS.md.
        project_doc_fallback_filenames: ['CLAUDE.md'],
        // Codex offers its todo list only when it is asked for.
        'tools.update_plan.enabled': true,
        ...(this.opts.team ? { 'agents.enabled': false } : {}),
        ...(this.opts.interactive ? { 'features.default_mode_request_user_input': true } : {}),
        ...(this.opts.mcpServers.length ? { mcp_servers: codexServers(this.opts.mcpServers) } : {}),
      },
    });
    this.bind(str(obj(result.thread).id));
  }
  protected async run(input: ResolvedInput) {
    this.turn = '';
    this.ids.clear();
    this.edits.clear();
    await this.ready();
    const { wire } = this;
    if (!wire) throw new Error('Closed transport');
    const { approvalPolicy, sandboxPolicy } = codexPolicy(this.policy);
    const model = this.opts.model ?? this.chosen;
    const skills = COMMAND_TEXT.test(input.text)
      ? await codexSkills(wire, this.opts.cwd).catch(() => [])
      : [];
    const started = await wire.call('turn/start', {
      threadId: this.providerSessionId,
      model,
      input: codexInput(input, skills),
      summary: 'auto',
      approvalPolicy,
      sandboxPolicy,
      effort: this.opts.reasoningEffort,
    });
    this.turn ||= str(obj(started.turn).id);
  }
}
export function codexLimits(data: Obj): UsageWindow[] {
  const bucket = obj(obj(data.rateLimitsByLimitId).codex ?? data.rateLimits);
  return [bucket.primary, bucket.secondary].map(obj).flatMap((w) => {
    const { usedPercent: used, windowDurationMins: minutes, resetsAt } = w;
    if (typeof used !== 'number' || !Number.isFinite(used)) return [];
    return [
      {
        usedPercent: Math.min(100, Math.max(0, used)),
        ...(typeof minutes === 'number' && minutes > 0 ? { minutes } : {}),
        ...(typeof resetsAt === 'number' ? { resetsAt: resetsAt * 1000 } : {}),
      },
    ];
  });
}
export function remainingQuota(data: Obj, now: number): number | null {
  const bucket = obj(obj(data.rateLimitsByLimitId).codex ?? data.rateLimits);
  if (bucket.limitId && bucket.limitId !== 'codex') return null;
  if (bucket.rateLimitReachedType) return 0;
  const windows = [bucket.primary, bucket.secondary].map(obj);
  const values = windows.flatMap((w) => {
    if (typeof w.resetsAt === 'number' && w.resetsAt * 1000 <= now) return [];
    const used = w.usedPercent;
    return typeof used === 'number' && Number.isFinite(used) && used >= 0
      ? [Math.max(0, 100 - used)]
      : [];
  });
  return values.length ? Math.min(...values) : null;
}
export class CodexAdapter extends NativeAdapter {
  readonly id = 'codex' as const;
  readonly sandbox = new CodexSandbox();
  override readonly desktop = {
    label: 'OpenAI Codex',
    install: 'https://developers.openai.com/codex/cli/',
    directories: ['%LOCALAPPDATA%/OpenAI/Codex/bin/*'],
  };
  readonly login = ['codex', 'login'];
  connectTools(name: string, command?: string[]) {
    return registerTools('codex', [], name, command);
  }
  async detect() {
    const version = await probe('codex', ['--version']);
    return {
      installed: version !== null,
      version: version ?? undefined,
      authenticated: version !== null && (await this.withAccount(async () => true, false)),
      hint: 'codex login',
    };
  }
  private async withAccount<T>(read: (wire: Wire) => Promise<T>, fallback: T): Promise<T> {
    const wire = this.launcher(
      'codex',
      ['app-server'],
      homedir(),
      async () => {},
      () => {},
    );
    const timeout = setTimeout(() => wire.close(), 10000);
    try {
      await wire.call('initialize', { clientInfo: { name: 'viber-desktop', version: '0.1.3' } });
      wire.write({ method: 'initialized' });
      if (
        obj((await wire.call('account/read', { refreshToken: false })).account).type !== 'chatgpt'
      )
        return fallback;
      return await read(wire);
    } catch {
      return fallback;
    } finally {
      clearTimeout(timeout);
      wire.close();
    }
  }
  async limits() {
    return this.withAccount(
      async (wire) => openWindows(codexLimits(obj(await wire.call('account/rateLimits/read', {})))),
      [],
    );
  }
  async capacity() {
    return this.withAccount<{ authenticated: boolean | null; remainingPercent: number | null }>(
      async (wire) => {
        const data = await wire.call('account/rateLimits/read', {}).catch(() => null);
        return { authenticated: true, remainingPercent: remainingQuota(obj(data), Date.now()) };
      },
      { authenticated: null, remainingPercent: null },
    );
  }
  async listCommands(cwd: string): Promise<ProviderCommand[]> {
    return this.withAccount(
      async (wire) =>
        (await codexSkills(wire, cwd)).map((s) => ({
          name: str(s.name),
          description:
            str(obj(s.interface).shortDescription) || str(s.shortDescription) || str(s.description),
        })),
      [],
    );
  }
  override async listModels() {
    return this.withAccount(async (wire) => {
      const result = await wire.call('model/list', { limit: 100 });
      return visibleModels(result.data).flatMap((row) => {
        const model = obj(row);
        const id = str(model.model) || str(model.id);
        if (!id || model.hidden === true) return [];
        const efforts = list(model.supportedReasoningEfforts).flatMap(
          (e) => ReasoningEffortSchema.safeParse(obj(e).reasoningEffort).data ?? [],
        );
        return [
          {
            id,
            label: str(model.displayName) || id,
            provider: this.id,
            supportsReasoningEffort: list(model.supportedReasoningEfforts).length > 0,
            ...(efforts.length ? { efforts } : {}),
            ...(model.description ? { description: str(model.description) } : {}),
          },
        ];
      });
    }, []);
  }
  override capabilities() {
    return {
      ...super.capabilities(),
      reasoningEffort: true,
      planMode: true,
      steer: true,
      images: true,
      nativeSubagents: true,
      enforcesNetworkOff: true,
      enforcesSandbox: true,
    };
  }
  async resume(id: string, opts: SessionOptions, sink: AdapterSink) {
    return new CodexSession(opts, sink, id, this.launcher);
  }
}
