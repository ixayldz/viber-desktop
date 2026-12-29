import { existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type AdapterApprovalRequest,
  type AdapterSink,
  type ItemBody,
  imageTypes,
  list,
  type McpServerConfig,
  type ModelInfo,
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
  type ToolImage,
} from '@viber-desktop/adapter-sdk';
import {
  createPrefixedId,
  ReasoningEffortSchema,
  type UsageWindow,
} from '@viber-desktop/contracts';

// Without the elicitation capability the CLI writes its questions as text and ends the turn.
const initialize = (questions = false) => ({
  protocolVersion: 1,
  clientCapabilities: {
    fs: { readTextFile: false, writeTextFile: false },
    terminal: false,
    ...(questions ? { elicitation: { form: {} } } : {}),
  },
});
const unsupported = (id: unknown) => ({
  jsonrpc: '2.0',
  id,
  error: { code: -32601, message: 'Unsupported request' },
});
function flatten(values: unknown): Obj[] {
  return list(values)
    .map(obj)
    .flatMap((v) => (Array.isArray(v.options) ? flatten(v.options) : [v]));
}
const option = (session: Obj, name: string) =>
  list(session.configOptions)
    .map(obj)
    .find((x) => x.category === name || x.id === name);
function catalog(session: Obj) {
  const config = option(session, 'model');
  const efforts = flatten(option(session, 'thought_level')?.options).flatMap(
    (o) => ReasoningEffortSchema.safeParse(o.value).data ?? [],
  );
  const models = flatten(config?.options ?? obj(session.models).availableModels).flatMap((v) => {
    const id = str(v.value) || str(v.modelId),
      label = str(v.name) || id;
    return id && /gemini/i.test(id + ' ' + label)
      ? [
          {
            id,
            label,
            provider: 'acp' as const,
            ...(efforts.length ? { supportsReasoningEffort: true, efforts } : {}),
          },
        ]
      : [];
  });
  return { config, models };
}
export function acpServers(servers: McpServerConfig[]) {
  const pairs = (values?: Record<string, string>) =>
    Object.entries(values ?? {}).map(([name, value]) => ({ name, value }));
  return servers.map((s) =>
    'url' in s
      ? { type: 'http', name: s.name, url: s.url, headers: pairs(s.headers) }
      : { name: s.name, command: s.command, args: s.args ?? [], env: pairs(s.env) },
  );
}
export function acpPrompt(input: ResolvedInput) {
  const images = input.imagePaths.flatMap((path) => {
    const mimeType = imageTypes[extname(path).toLowerCase()];
    return mimeType
      ? [{ type: 'image', mimeType, data: readFileSync(path).toString('base64') }]
      : [];
  });
  const preface = input.preface ? [{ type: 'text', text: input.preface }] : [];
  return [...images, ...preface, { type: 'text', text: input.text }];
}
// The CLI reads AGENTS.md and GEMINI.md by itself. Notes written for Claude are passed on.
export function claudeNotes(cwd: string) {
  if (['AGENTS.md', 'GEMINI.md'].some((name) => existsSync(join(cwd, name)))) return '';
  try {
    const notes = readFileSync(join(cwd, 'CLAUDE.md'), 'utf8').slice(0, 32_768).trim();
    return notes && `Instructions for this project, from CLAUDE.md:\n${notes}\n`;
  } catch {
    return '';
  }
}
// These control the CLI itself. Viber Desktop has its own places for them.
const ownCommands = /^(?:goal|schedule|usage|plan|agy-.*|antigravity-.*)$/;
const fileUri = /^\/(?=[A-Za-z]:\/)/;
// Antigravity describes each tool in `rawInput`. Other fields are only labels.
export function acpItem(update: Obj, cwd: string): ItemBody {
  const input = obj(update.rawInput ?? update.args),
    name = str(update.name);
  const path = (str(input.Path) || str(obj(list(update.locations)[0]).path)).replace(fileUri, '');
  const raw = update.rawOutput;
  const output = str(raw) || str(obj(raw).output);
  if (str(input.CommandLine)) {
    const code = /^Command exited with code (-?\d+)\.\s*/.exec(output);
    return {
      type: 'command',
      command: str(input.CommandLine),
      cwd: str(input.Cwd) || cwd,
      output: code ? output.slice(code[0].length) : output,
      ...(code ? { exitCode: Number(code[1]) } : {}),
    };
  }
  if (str(input.ServerName))
    return {
      type: 'tool_call',
      server: str(input.ServerName),
      tool: str(input.ToolName) || name,
      input: input.Arguments ?? {},
      ...(output ? { output: output.slice(0, 8000) } : {}),
      readOnly: false,
    };
  const query = str(input.query) || str(input.Query);
  if (/web/i.test(name) && query) return { type: 'web_search', query };
  if (update.kind === 'edit' && path)
    return { type: 'file_change', changes: [{ path, kind: 'modify' }] };
  return {
    type: 'tool_call',
    // The title of a file tool is the full path. The input shows it already.
    tool: (path && name) || str(update.title) || name || 'Antigravity',
    input: path ? { path } : {},
    readOnly: ['read', 'search', 'fetch', 'think'].includes(str(update.kind)),
  };
}
// Before it uses a tool, the CLI looks up the tool's description in its own folder. That says
// nothing about the task.
export function readsToolNotes(call: Obj, home = homedir()) {
  const path = str(obj(call.rawInput ?? call.args).Path) || str(obj(list(call.locations)[0]).path);
  const folder = resolve(home, '.gemini', 'antigravity-cli', 'mcp') + sep;
  return (
    call.kind === 'read' && Boolean(path) && resolve(path.replace(fileUri, '')).startsWith(folder)
  );
}
// The CLI keeps the pictures of a tool in its own folder and only names the files.
export function offloadedImages(output: string, home = homedir()): ToolImage[] {
  const folder = resolve(home, '.gemini', 'antigravity-cli', 'brain') + sep;
  return Array.from(output.matchAll(/\[Resource offloaded to (file:\/\/[^\]\s]+)\]/g)).flatMap(
    ([, url = '']) => {
      try {
        const path = fileURLToPath(url);
        const mimeType = imageTypes[extname(path).toLowerCase()];
        return mimeType && path.startsWith(folder)
          ? [{ data: readFileSync(path).toString('base64'), mimeType }]
          : [];
      } catch {
        return [];
      }
    },
  );
}
const planSteps = (steps: unknown): PlanStep[] =>
  list(steps)
    .map(obj)
    .map((step) => {
      const status = step.status === 'completed' ? 'done' : step.status;
      return {
        text: str(step.title) || str(step.content),
        status: status === 'done' || status === 'in_progress' ? status : 'pending',
      };
    });
class AntigravitySession extends NativeSession {
  private async answer(params: Obj, ref: unknown): Promise<Obj> {
    const form = readForm(params.requestedSchema);
    if (!this.opts.interactive || params.mode !== 'form' || !form.questions.length)
      return { action: 'decline' };
    this.flush();
    const decision = await this.sink.requestApproval({
      kind: 'question',
      summary: form.questions[0]?.question ?? 'Gemini',
      input: { questions: form.questions },
      options: ['allow_once', 'deny'],
      providerRef: ref,
    });
    return decision.decision === 'deny'
      ? { action: 'decline' }
      : { action: 'accept', content: form.content(decision.answers) };
  }
  private approvalFor(call: Obj, ref: unknown): AdapterApprovalRequest {
    const body = acpItem(call, this.opts.cwd);
    const base = {
      options: ['allow_once', 'allow_session', 'deny'] as AdapterApprovalRequest['options'],
      providerRef: ref,
    };
    const summary = str(call.title) || str(call.name) || 'Antigravity';
    if (body.type === 'command')
      return { ...base, kind: 'command', summary, command: body.command, cwd: body.cwd };
    if (body.type === 'file_change')
      return { ...base, kind: 'file_write', summary, paths: body.changes.map((c) => c.path) };
    if (body.type === 'tool_call' && body.server)
      return {
        ...base,
        kind: 'mcp_tool',
        tool: `mcp__${body.server}__${body.tool}`,
        summary: `${body.server} · ${body.tool}`,
        input: body.input,
      };
    if (body.type === 'web_search')
      return {
        ...base,
        kind: 'network',
        tool: 'WebSearch',
        summary: body.query,
        input: { query: body.query },
      };
    return {
      ...base,
      kind: 'other',
      tool: str(call.name) || summary,
      summary,
      input: call.rawInput,
    };
  }
  private readonly tools = new Map<string, { id: string; call: Obj }>();
  private readonly refused: string[] = [];
  private session: Obj = {};
  private loaded = false;
  protected async receive(msg: Obj) {
    const { wire, tools, refused } = this;
    if (!wire) return;
    const params = obj(msg.params),
      update = obj(params.update);
    if (msg.id !== undefined) {
      if (msg.method === 'elicitation/create')
        return wire.write({
          jsonrpc: '2.0',
          id: msg.id,
          result: await this.answer(params, msg.id),
        });
      if (msg.method !== 'session/request_permission') return wire.write(unsupported(msg.id));
      const options = list(params.options).map(obj);
      const allow = options.find((o) => o.kind === 'allow_once'),
        deny = options.find((o) => o.kind === 'reject_once');
      // Viber Desktop remembers session approvals. The CLI keeps asking for every call.
      const request = this.approvalFor(obj(params.toolCall), msg.id);
      const decision = allow ? await this.sink.requestApproval(request) : null;
      if (decision?.decidedBy === 'user') refused.push(refusalNote(request, decision));
      const selected = decision && decision.decision !== 'deny' ? allow : deny;
      return wire.write({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          outcome: selected
            ? { outcome: 'selected', optionId: selected.optionId }
            : { outcome: 'cancelled' },
        },
      });
    }
    // Loading a session repeats its history. It is already in Viber Desktop.
    if (!this.loaded || msg.method !== 'session/update') return;
    if (params.sessionId !== this.providerSessionId) return;
    const kind = update.sessionUpdate;
    if (kind === 'agent_message_chunk') this.append(str(obj(update.content).text));
    if (kind === 'agent_thought_chunk') this.think(str(obj(update.content).text));
    if (kind === 'usage_update' && Number(update.size) > 0)
      this.usage = {
        ...this.usage,
        contextPercent: Math.min(100, (Number(update.used ?? 0) / Number(update.size)) * 100),
      };
    if (kind === 'plan') this.sink.emit({ type: 'plan', steps: planSteps(update.entries) });
    if (kind !== 'tool_call' && kind !== 'tool_call_update') return;
    // These two are shown as the plan and as a question card.
    if (update.name === 'update_steps') {
      const steps = planSteps(obj(update.rawInput ?? update.args).steps);
      if (steps.length) this.sink.emit({ type: 'plan', steps });
      return;
    }
    if (update.name === 'ask_question') return;
    const key = str(update.toolCallId),
      known = tools.get(key);
    const call = { ...known?.call, ...update };
    const id = known?.id ?? createPrefixedId('itm');
    tools.set(key, { id, call });
    if (readsToolNotes(call)) return;
    this.flush();
    const body = acpItem(call, this.opts.cwd);
    if (update.status === 'completed' || update.status === 'failed')
      this.sink.emit({
        type: 'itemCompleted',
        itemId: id,
        body,
        status: update.status,
        ...(body.type === 'tool_call' && body.server
          ? { images: offloadedImages(str(update.rawOutput)) }
          : {}),
      });
    else if (!known) this.sink.emit({ type: 'itemStarted', itemId: id, body });
  }
  protected async open() {
    this.loaded = false;
    const wire = this.connect('agy', ['acp']);
    const init = await wire.call('initialize', initialize(this.opts.interactive));
    if (init.protocolVersion !== 1) throw new Error('Unsupported ACP version');
    const options = {
      cwd: this.opts.cwd,
      mcpServers: acpServers(this.opts.mcpServers),
      _meta: {
        antigravity: {
          systemPrompt: { append: claudeNotes(this.opts.cwd) + this.opts.systemPromptAppend },
        },
      },
    };
    let session: Obj;
    if (this.providerSessionId) {
      if (!obj(init.agentCapabilities).loadSession) throw new Error('ACP session/load unavailable');
      session = await wire.call('session/load', { ...options, sessionId: this.providerSessionId });
    } else {
      session = await wire.call('session/new', options);
      this.bind(str(session.sessionId));
    }
    const sessionId = this.providerSessionId;
    const { models, config } = catalog(session);
    const wanted = this.opts.model;
    const selected = wanted
      ? models.find((m) => m.id === wanted || wanted.startsWith(`${m.id}-`))?.id
      : models[0]?.id;
    if (wanted && !selected)
      throw Error('Seçilen Gemini modeli hesapta bulunamadı. Model listesini yenileyin.');
    if (selected) {
      if (config)
        await wire.call('session/set_config_option', {
          sessionId,
          configId: config.id,
          value: selected,
        });
      else await wire.call('session/set_model', { sessionId, modelId: selected });
    } else if (config || session.models) throw Error('Kullanılabilir Gemini modeli bulunamadı.');
    this.session = session;
    this.loaded = true;
  }
  protected async run(input: ResolvedInput) {
    // Only the person's own plan request may use the soft plan mode of the CLI.
    if (this.policy.readOnly && !input.planOnly)
      throw new Error('Antigravity ACP cannot guarantee read-only mode');
    this.tools.clear();
    this.refused.length = 0;
    await this.ready();
    const { wire, session, refused, providerSessionId: sessionId } = this;
    if (!wire) throw new Error('Closed transport');
    const settings = {
      thought_level: this.opts.reasoningEffort,
      mode: input.planOnly
        ? 'plan'
        : this.policy.mode === 'auto_edits' || this.policy.mode === 'auto'
          ? 'accept-edits'
          : 'default',
    };
    for (const [name, value] of Object.entries(settings)) {
      const target = option(session, name);
      if (value && flatten(target?.options).some((o) => o.value === value))
        await wire.call('session/set_config_option', { sessionId, configId: target?.id, value });
    }
    let result = await wire.call('session/prompt', { sessionId, prompt: acpPrompt(input) });
    // The CLI only learns that a step was refused. The person's reason follows as a prompt.
    for (;;) {
      const text = refused.splice(0).filter(Boolean).join('\n\n');
      if (!text || result.stopReason !== 'end_turn') break;
      this.flush();
      result = await wire.call('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
    }
    const u = obj(result.usage);
    if (Object.keys(u).length)
      this.usage = {
        ...this.usage,
        inputTokens: Number(u.inputTokens ?? 0),
        outputTokens: Number(u.outputTokens ?? 0),
        cachedTokens: Number(u.cachedReadTokens ?? 0),
      };
    if (result.stopReason === 'cancelled') await this.interrupt();
    else
      this.complete(
        result.stopReason === 'end_turn' ? undefined : 'ACP stopped: ' + str(result.stopReason),
      );
  }
}
// "Gemini Models<tab>Weekly Limit Remaining<tab>84%<tab>2027-01-03T21:37:25Z"
export function agyLimits(output: string): UsageWindow[] {
  return output.split('\n').flatMap((line) => {
    const [group = '', kind = '', left = '', until = ''] = line.trim().split('\t');
    const percent = /^(\d+(?:\.\d+)?)%$/.exec(left)?.[1];
    if (!group.startsWith('Gemini') || !/remaining/i.test(kind) || !percent) return [];
    const minutes = /weekly/i.test(kind) ? 10080 : /5|five/i.test(kind) ? 300 : undefined;
    const resetsAt = Date.parse(until);
    return [
      {
        usedPercent: Math.min(100, Math.max(0, 100 - Number(percent))),
        ...(minutes ? { minutes } : {}),
        ...(resetsAt > 0 ? { resetsAt } : {}),
      },
    ];
  });
}
export class AntigravityAdapter extends NativeAdapter {
  readonly id = 'acp' as const;
  override readonly desktop = {
    label: 'Google Gemini',
    install: 'https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli',
    directories: ['%LOCALAPPDATA%/agy/bin'],
  };
  readonly login = ['agy', 'acp', '--login'];
  connectTools(name: string, command?: string[]) {
    return registerTools('agy', [], name, command);
  }
  private cached?: ModelInfo[];
  override capabilities() {
    return {
      ...super.capabilities(),
      images: true,
      reasoningEffort: true,
      planMode: true,
      nativeSubagents: true,
    };
  }
  async listCommands(cwd: string): Promise<ProviderCommand[]> {
    return (await this.discover(cwd)).commands
      .map(obj)
      .filter((c) => str(c.name) && !ownCommands.test(str(c.name)))
      .map((c) => ({ name: str(c.name), description: str(c.description) }));
  }
  private async discover(folder?: string) {
    const cwd = folder ?? tmpdir();
    // The CLI sends the commands of the folder shortly after the session was made.
    let found: (commands: unknown[]) => void = () => {};
    const commands = new Promise<unknown[]>((resolve) => {
      found = resolve;
    });
    const wire = this.launcher(
      'agy',
      ['acp'],
      cwd,
      async (msg) => {
        const update = obj(obj(msg.params).update);
        if (update.sessionUpdate === 'available_commands_update')
          found(list(update.availableCommands));
        if (msg.id !== undefined) wire.write(unsupported(msg.id));
      },
      () => found([]),
    );
    const timer = setTimeout(() => {
      found([]);
      wire.close();
    }, 12000);
    try {
      await wire.call('initialize', initialize());
      const session = await wire.call('session/new', { cwd, mcpServers: [] });
      if (!str(session.sessionId)) throw Error('Missing ACP session');
      this.cached = catalog(session).models;
      return { models: this.cached, commands: folder ? await commands : [] };
    } finally {
      clearTimeout(timer);
      wire.close();
    }
  }
  async limits() {
    return openWindows(agyLimits((await probe('agy', ['usage'])) ?? ''));
  }
  override async listModels(): Promise<ModelInfo[]> {
    return this.cached ?? (await this.discover()).models;
  }
  async detect() {
    // On a cold Windows launch the signed binary may still be undergoing its first scan.
    const version = await probe('agy', ['--version'], process.env, 15000);
    this.cached = undefined;
    let authenticated: boolean | null = false;
    if (version) {
      try {
        await this.discover();
        authenticated = true;
      } catch (e) {
        authenticated = String(e).includes('-32000') ? false : null;
      }
    }
    return {
      installed: version !== null,
      version: version ?? undefined,
      authenticated,
      hint: 'agy acp --login',
    };
  }
  async resume(id: string, opts: SessionOptions, sink: AdapterSink) {
    return new AntigravitySession(opts, sink, id, this.launcher);
  }
}
