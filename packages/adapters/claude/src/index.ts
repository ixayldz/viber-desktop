import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import {
  type AdapterApprovalRequest,
  type AdapterSink,
  type EffectivePolicy,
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
  registerTools,
  type SessionOptions,
  str,
} from '@viber-desktop/adapter-sdk';
import {
  createPrefixedId,
  QUOTA_EXHAUSTED,
  ReasoningEffortSchema,
  SUBSCRIPTION_UNAVAILABLE,
  type UsageWindow,
} from '@viber-desktop/contracts';

export function claudeTools(policy: EffectivePolicy, interactive = false, team = false) {
  return [
    'Read,Grep,Glob',
    ...(policy.network === 'on' ? ['WebSearch,WebFetch'] : []),
    ...(policy.readOnly ? [] : ['Edit,Write,NotebookEdit,Bash,Skill']),
    ...(interactive || !policy.readOnly
      ? [`${team ? '' : 'Task,TaskStop,'}TodoWrite,ToolSearch`]
      : []),
    ...(interactive ? ['AskUserQuestion'] : []),
  ].join(',');
}
// The person's and the project's notes, skills, agents and MCP servers are loaded. Their settings
// may not decide for the person: an ask rule wins over every allow rule and permission mode, so
// Viber Desktop sees each request. Files the CLI may edit by itself in this mode are the exception.
export function claudeSettings(mode: EffectivePolicy['mode']) {
  return JSON.stringify({
    disableAllHooks: true,
    disableSkillShellExecution: true,
    autoMemoryEnabled: false,
    sandbox: { autoAllowBashIfSandboxed: false },
    permissions: {
      disableBypassPermissionsMode: 'disable',
      ask: [
        'Bash',
        'WebFetch',
        'mcp__*',
        ...(mode === 'auto_edits' || mode === 'auto' ? [] : editors),
      ],
    },
  });
}
const editors = ['Edit', 'Write', 'NotebookEdit'];
// These control the CLI itself or need its own window. Viber Desktop has its own places for them.
const ownCommands =
  /^(?:__.*|workflow-.*|reload-.*|design.*|artifact-.*|usage.*|extra-usage|.*-widget-builder|(?:built-in|chrome)-browser|slides|docs|morning|google-workspace|computer-use|import(?:-memory)?|update-config|fewer-permission-prompts|loop|schedule|send-to-project|plugin-authoring|advisor|agents|list-agents|auto-mode-setup|autocompact|clear|color|config|output-style|effort|fast|focus|heapdump|mcp|model|rename|ultrareview|insights|recap|skill-doctor|doctor|debug|goal|team-onboarding)$/;
export function claudeArgs(
  policy: EffectivePolicy,
  id: string,
  opts: Partial<SessionOptions> = {},
  mcpConfig?: string,
) {
  return [
    '--print',
    '--settings',
    claudeSettings(policy.mode),
    '--verbose',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--permission-mode',
    policy.readOnly
      ? 'plan'
      : policy.mode === 'auto_edits' || policy.mode === 'auto'
        ? 'acceptEdits'
        : 'manual',
    '--permission-prompts',
    'host',
    '--permission-prompt-tool',
    'stdio',
    '--tools',
    claudeTools(policy, opts.interactive, opts.team),
    // The person's own MCP servers belong to their tasks, not to automated roles.
    ...(opts.interactive ? [] : ['--strict-mcp-config']),
    ...(mcpConfig ? ['--mcp-config', mcpConfig] : []),
    ...(opts.systemPromptAppend ? ['--append-system-prompt', opts.systemPromptAppend] : []),
    ...(opts.reasoningEffort ? ['--effort', opts.reasoningEffort] : []),
    ...(id ? ['--resume', id] : []),
    ...(opts.model ? ['--model', opts.model] : []),
  ];
}
export const claudeEnv = {
  // Every command starts in the directory shown on its approval card.
  CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1',
  // The CLI exits with the turn, so a background command would be lost without notice.
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
  // Newer models get no todo list unless asked. TodoWrite sends the whole list every time.
  CLAUDE_CODE_ENABLE_TODO_TOOLS: '1',
  CLAUDE_CODE_ENABLE_TASKS: '0',
};
function textOf(content: unknown) {
  if (typeof content === 'string') return content;
  return list(content)
    .map((b) => str(obj(b).text))
    .filter(Boolean)
    .join('\n');
}
export function claudeCommandResult(block: Obj, result: Obj) {
  // Appended by the CLI after every command because of the fixed working directory.
  const output = textOf(block.content).replace(
    /(?:^|\r?\n)Shell cwd was reset to [^\r\n]*\s*$/,
    '',
  );
  if (!block.is_error)
    // Some tools report a meaningful nonzero code, such as grep without a match, as success.
    return { output, exitCode: result.returnCodeInterpretation ? undefined : 0 };
  const code = /^Exit code (\d+)(?:\r?\n|$)/.exec(output);
  return code
    ? { output: output.slice(code[0].length), exitCode: Number(code[1]) }
    : { output, exitCode: undefined };
}
export function claudeMcpConfig(servers: McpServerConfig[]) {
  const entries = servers.map((s) => [
    s.name,
    'url' in s
      ? { type: 'http', url: s.url, headers: s.headers, timeout: s.timeoutMs }
      : { type: 'stdio', command: s.command, args: s.args ?? [], env: s.env ?? {} },
  ]);
  return JSON.stringify({ mcpServers: Object.fromEntries(entries) });
}
export function claudeContent(input: ResolvedInput) {
  const images = input.imagePaths.flatMap((path) => {
    const media_type = imageTypes[extname(path).toLowerCase()];
    if (!media_type) return [];
    const data = readFileSync(path).toString('base64');
    return [{ type: 'image', source: { type: 'base64', media_type, data } }];
  });
  // A command is recognized only in the last block.
  const preface = input.preface ? [{ type: 'text', text: input.preface }] : [];
  const blocks = [...images, ...preface];
  return blocks.length ? [...blocks, { type: 'text', text: input.text }] : input.text;
}
const planStatus = (status: unknown): PlanStep['status'] =>
  status === 'completed' ? 'done' : status === 'in_progress' ? 'in_progress' : 'pending';
const cut = (text: string, size = 8000) =>
  text.length > size ? `${text.slice(0, size)}\n… (${text.length - size})` : text;

// Shown as a plan or a question card, or of no interest to the person.
const hidden = ['TodoWrite', 'AskUserQuestion', 'ToolSearch'];
type Tool = { id: string; name: string; input: Obj; sandboxed?: boolean };
const windowMinutes: Record<string, number> = { five_hour: 300, seven_day: 10080 };
// Reads the limits that come with every answer. Windows of single models are left out.
export function claudeLimits(info: unknown): UsageWindow[] {
  return Object.entries(windowMinutes).flatMap(([name, minutes]) => {
    const { utilization, resetsAt } = obj(obj(obj(info).unifiedWindows)[name]);
    if (typeof utilization !== 'number' || typeof resetsAt !== 'number') return [];
    const usedPercent = Math.min(100, Math.max(0, utilization * 100));
    return [{ minutes, usedPercent, resetsAt: resetsAt * 1000 }];
  });
}

class ClaudeSession extends NativeSession {
  // Messages sent while a turn runs, until the CLI hands them to the model.
  private readonly waiting = new Set<string>();
  private readonly tools = new Map<string, Tool>();
  constructor(
    opts: SessionOptions,
    sink: AdapterSink,
    id: string,
    launcher: ConstructorParameters<typeof NativeSession>[3],
    private readonly onLimits: (limits: UsageWindow[]) => void,
  ) {
    super(opts, sink, id, launcher);
  }
  private approvalFor(tool: string, input: Obj, ref: unknown): AdapterApprovalRequest {
    const request = {
      tool,
      options: ['allow_once', 'allow_session', 'deny'] as AdapterApprovalRequest['options'],
      providerRef: ref,
    };
    const command = str(input.command);
    if (tool === 'Bash' && command)
      return {
        ...request,
        kind: 'command',
        summary: str(input.description).split(/\r?\n/)[0]?.trim() || command,
        command,
        cwd: this.opts.cwd,
      };
    const path = str(input.file_path) || str(input.notebook_path) || str(input.path);
    if (['Edit', 'Write', 'NotebookEdit'].includes(tool) && path)
      return {
        ...request,
        kind: 'file_write',
        summary: `${tool} ${path}`,
        paths: [path],
        input: {
          before: cut(str(input.old_string), 4000),
          after: cut(str(input.new_string) || str(input.content) || str(input.new_source), 4000),
        },
      };
    if (['Read', 'Grep', 'Glob'].includes(tool))
      return {
        ...request,
        kind: 'file_read',
        summary: `${tool} ${path || str(input.pattern)}`,
        paths: path ? [path] : [],
      };
    if (tool === 'WebFetch' || tool === 'WebSearch')
      return {
        ...request,
        kind: 'network',
        summary: str(input.url) || str(input.query) || tool,
        input: { url: str(input.url), query: str(input.query) },
      };
    if (tool === 'AskUserQuestion')
      return {
        ...request,
        kind: 'question',
        summary: str(obj(list(input.questions)[0]).question) || 'Claude',
        input: { questions: input.questions },
        options: ['allow_once', 'deny'],
      };
    const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
    return {
      ...request,
      kind: mcp ? 'mcp_tool' : 'other',
      summary: mcp
        ? `${mcp[1]} · ${mcp[2]}`
        : [tool, str(input.skill) || str(input.description)].filter(Boolean).join(' · '),
      input,
    };
  }
  private toolStarted(block: Obj) {
    const name = str(block.name),
      input = obj(block.input),
      id = createPrefixedId('itm');
    this.tools.set(str(block.id), { id, name, input });
    if (name === 'TodoWrite')
      return this.sink.emit({
        type: 'plan',
        steps: list(input.todos)
          .map(obj)
          .map((t) => ({ text: str(t.content), status: planStatus(t.status) })),
      });
    if (hidden.includes(name)) return;
    this.sink.emit({
      type: 'itemStarted',
      itemId: id,
      body: this.toolBody(name, input),
    });
  }
  private toolBody(name: string, input: Obj, output?: string) {
    if (name === 'Bash')
      return {
        type: 'command' as const,
        command: str(input.command),
        cwd: this.opts.cwd,
        output: '',
      };
    if (name === 'WebSearch') return { type: 'web_search' as const, query: str(input.query) };
    if (name === 'Task' || name === 'Agent')
      return {
        type: 'subagent' as const,
        description: str(input.description) || str(input.prompt).slice(0, 200) || name,
      };
    const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
    const path = str(input.file_path) || str(input.notebook_path) || str(input.path);
    return {
      type: 'tool_call' as const,
      ...(mcp?.[1] ? { server: mcp[1] } : {}),
      tool: mcp?.[2] ?? name,
      input: mcp
        ? input
        : {
            ...(path ? { path } : {}),
            ...(input.pattern ? { pattern: input.pattern } : {}),
            ...(input.url ? { url: input.url } : {}),
            ...(input.skill ? { skill: input.skill } : {}),
          },
      ...(output && (mcp || name === 'WebFetch') ? { output: cut(output) } : {}),
      readOnly: ['Read', 'Grep', 'Glob', 'WebFetch'].includes(name),
    };
  }
  private toolFinished(block: Obj, result: Obj, tool: Tool) {
    const { id, name, input } = tool;
    const failed = Boolean(block.is_error);
    if (hidden.includes(name)) return;
    const body = this.toolBody(name, input, textOf(block.content));
    const path = str(input.file_path) || str(input.notebook_path);
    const changed = ['Edit', 'Write', 'NotebookEdit'].includes(name) && !failed && path;
    const images = list(block.content)
      .map((part) => obj(obj(part).source))
      .filter((source) => source.type === 'base64' && str(source.data))
      .map((source) => ({ data: str(source.data), mimeType: str(source.media_type) }));
    this.sink.emit({
      type: 'itemCompleted',
      itemId: id,
      status: failed ? 'failed' : 'completed',
      ...(name.startsWith('mcp__') ? { images } : {}),
      body: changed
        ? {
            type: 'file_change',
            changes: [{ path, kind: result.type === 'create' ? 'add' : 'modify' }],
          }
        : body.type === 'command'
          ? {
              ...body,
              ...claudeCommandResult(block, result),
              ...(tool.sandboxed ? { sandboxed: true } : {}),
            }
          : body,
    });
  }
  private async permission(msg: Obj) {
    const req = obj(msg.request),
      input = obj(req.input),
      tool = str(req.tool_name);
    const decision =
      req.subtype === 'can_use_tool'
        ? await this.sink.requestApproval(this.approvalFor(tool, input, msg.request_id))
        : undefined;
    const known = this.tools.get(str(req.tool_use_id));
    if (known && decision?.command) known.sandboxed = true;
    // Viber Desktop remembers session approvals. The CLI must keep asking for every call.
    const response =
      decision && decision.decision !== 'deny'
        ? {
            behavior: 'allow',
            updatedInput:
              tool === 'AskUserQuestion'
                ? { ...input, answers: decision.answers ?? {} }
                : { ...input, ...(decision.command ? { command: decision.command } : {}) },
          }
        : { behavior: 'deny', message: decision?.feedback || 'Denied' };
    this.wire?.write({
      type: 'control_response',
      response: { subtype: 'success', request_id: msg.request_id, response },
    });
  }
  private send(input: ResolvedInput, uuid = crypto.randomUUID()) {
    this.wire?.write({
      type: 'user',
      message: { role: 'user', content: claudeContent(input) },
      parent_tool_use_id: null,
      session_id: this.providerSessionId,
      uuid,
    });
    return uuid;
  }
  async steer(input: ResolvedInput) {
    if (!this.wire) throw new Error('No active turn');
    this.waiting.add(this.send(input));
  }
  private folder?: string;
  private limited = false;
  private context = 0;
  // The CLI reports the cost of everything since it was started.
  private spent = 0;
  private cleanup() {
    if (this.folder) rmSync(this.folder, { recursive: true, force: true });
    this.folder = undefined;
  }
  // The CLI has read the file once it reports its session. When it never gets there, the file and
  // the tokens in it must go as well.
  protected override closed() {
    this.cleanup();
  }
  protected async open() {
    this.spent = 0;
    // A file keeps tokens in headers and environment values out of the process list.
    if (this.opts.mcpServers.length)
      this.folder = mkdtempSync(join(tmpdir(), 'viber-desktop-mcp-'));
    const config = this.folder && join(this.folder, 'mcp.json');
    if (config) writeFileSync(config, claudeMcpConfig(this.opts.mcpServers), { mode: 0o600 });
    const args = claudeArgs(this.policy, this.providerSessionId, this.opts, config);
    this.connect('claude', args, claudeEnv);
  }
  protected async receive(msg: Obj) {
    if (msg.type === 'assistant' && msg.error === 'rate_limit') this.limited = true;
    if (msg.type === 'control_request') return this.permission(msg);
    if (msg.type === 'rate_limit_event') this.onLimits(claudeLimits(msg.rate_limit_info));
    if (msg.type === 'command_lifecycle' && msg.state !== 'queued')
      this.waiting.delete(str(msg.command_uuid));
    if (msg.type === 'system') {
      if (msg.subtype === 'init') {
        this.cleanup();
        this.bind(str(msg.session_id));
      }
      if (msg.subtype === 'compact_boundary')
        this.sink.emit({ type: 'notice', level: 'info', text: 'Konuşma bağlamı özetlendi.' });
    }
    // A subagent's own words are not part of this conversation. Its tools are shown.
    const main = !msg.parent_tool_use_id;
    if (msg.type === 'stream_event' && main) {
      const delta = obj(obj(msg.event).delta);
      if (delta.type === 'text_delta') this.append(str(delta.text));
      if (delta.type === 'thinking_delta') this.think(str(delta.thinking));
    }
    if (msg.type === 'assistant') {
      const blocks = list(obj(msg.message).content).map(obj);
      if (main) {
        const thought = blocks.map((b) => str(b.thinking)).join('');
        if (thought) this.flushThought(thought);
        const text = blocks.map((b) => str(b.text)).join('');
        if (text) this.flush(text);
        const u = obj(obj(msg.message).usage);
        this.context =
          Number(u.input_tokens ?? 0) +
          Number(u.cache_read_input_tokens ?? 0) +
          Number(u.cache_creation_input_tokens ?? 0);
      }
      for (const b of blocks) if (b.type === 'tool_use') this.toolStarted(b);
    }
    if (msg.type === 'user')
      for (const b of list(obj(msg.message).content).map(obj)) {
        const tool = this.tools.get(str(b.tool_use_id));
        if (tool) this.toolFinished(b, obj(msg.tool_use_result), tool);
      }
    if (msg.type === 'result') {
      if (msg.is_error && /can['’]t use your Claude subscription/i.test(str(msg.result)))
        return this.complete(SUBSCRIPTION_UNAVAILABLE);
      if (this.limited && msg.is_error) return this.complete(QUOTA_EXHAUSTED);
      const u = obj(msg.usage);
      const size = Math.max(
        0,
        ...Object.values(obj(msg.modelUsage)).map((m) => Number(obj(m).contextWindow ?? 0)),
      );
      const total = typeof msg.total_cost_usd === 'number' ? msg.total_cost_usd : undefined;
      this.usage = {
        inputTokens: Number(u.input_tokens ?? 0),
        outputTokens: Number(u.output_tokens ?? 0),
        cachedTokens: Number(u.cache_read_input_tokens ?? 0),
        costUsd: total === undefined ? undefined : Math.max(0, total - this.spent),
        ...(size && this.context
          ? { contextPercent: Math.min(100, (this.context / size) * 100) }
          : {}),
      };
      const failed = msg.is_error || msg.subtype !== 'success';
      // The CLI starts another round by itself for a message it has not read yet.
      if (!failed && this.waiting.size) return;
      this.spent = total ?? this.spent;
      this.complete(
        failed ? str(msg.result) || 'Claude Code failed. Check claude auth status' : undefined,
      );
    }
  }
  protected async run(input: ResolvedInput) {
    this.limited = false;
    this.context = 0;
    this.waiting.clear();
    this.tools.clear();
    await this.ready();
    this.send(input);
  }
}
export class ClaudeAdapter extends NativeAdapter {
  readonly id = 'claude' as const;
  override readonly desktop = {
    label: 'Claude Code',
    install: 'https://code.claude.com/docs/en/setup',
    directories: ['%USERPROFILE%/.local/bin'],
  };
  readonly login = ['claude', 'auth', 'login'];
  connectTools(name: string, command?: string[]) {
    return registerTools('claude', ['--scope', 'user'], name, command);
  }
  private windows: UsageWindow[] = [];
  private models?: ModelInfo[];
  async detect() {
    const version = await probe('claude', ['--version']);
    const status = version ? await probe('claude', ['auth', 'status', '--json']) : null;
    let authenticated = false;
    try {
      authenticated = !!status && obj(JSON.parse(status)).loggedIn === true;
    } catch {}
    this.models = undefined;
    return {
      installed: version !== null,
      version: version ?? undefined,
      authenticated,
      hint: 'claude auth login',
    };
  }
  override capabilities() {
    return {
      ...super.capabilities(),
      planMode: true,
      steer: true,
      images: true,
      reasoningEffort: true,
      nativeSubagents: true,
      rewritesCommands: true,
    };
  }
  // Known only after a turn in this session of Viber Desktop. The CLI reports it with every answer.
  async limits() {
    return openWindows(this.windows);
  }
  async capacity() {
    const open = openWindows(this.windows).map((l) => 100 - l.usedPercent);
    return {
      authenticated: true,
      remainingPercent: open.length ? Math.max(0, Math.min(...open)) : null,
    };
  }
  // The CLI knows the account's models and the folder's commands. Asking does not start a turn.
  private discover(cwd?: string) {
    return new Promise<Obj>((resolve, reject) => {
      const own = cwd ? ['--settings', claudeSettings('supervised')] : ['--restricted'];
      const args = ['--print', ...own, '--strict-mcp-config', '--verbose'];
      const streams = ['--input-format', 'stream-json', '--output-format', 'stream-json'];
      const wire = this.launcher(
        'claude',
        [...args, ...streams],
        cwd ?? tmpdir(),
        async (msg) => {
          if (msg.type !== 'control_response') return;
          resolve(obj(obj(msg.response).response));
          wire.close();
        },
        reject,
      );
      const timer = setTimeout(() => wire.close(), 15000);
      timer.unref?.();
      wire.write({
        type: 'control_request',
        request_id: 'models',
        request: { subtype: 'initialize' },
      });
    });
  }
  async listCommands(cwd: string): Promise<ProviderCommand[]> {
    const info = await this.discover(cwd);
    return list(info.commands)
      .map(obj)
      .flatMap((c) => {
        const name = str(c.name);
        if (!name || ownCommands.test(name)) return [];
        const hint = str(c.argumentHint);
        return [{ name, description: str(c.description), ...(hint ? { hint } : {}) }];
      });
  }
  override async listModels(): Promise<ModelInfo[]> {
    if (this.models) return this.models;
    const known = await this.discover()
      .then((info) =>
        list(info.models)
          .map(obj)
          .flatMap((m) => {
            const id = str(m.value);
            if (!id || id === 'default') return [];
            const efforts = list(m.supportedEffortLevels).flatMap(
              (e) => ReasoningEffortSchema.safeParse(e).data ?? [],
            );
            return [
              {
                id,
                label: str(m.displayName) || id,
                provider: this.id,
                supportsReasoningEffort: efforts.length > 0,
                efforts,
                ...(m.description ? { description: str(m.description) } : {}),
              },
            ];
          }),
      )
      .catch(() => []);
    if (known.length) this.models = known;
    return known.length
      ? known
      : ['sonnet', 'opus', 'haiku'].map((id) => ({ id, label: id, provider: this.id }));
  }
  async resume(id: string, opts: SessionOptions, sink: AdapterSink) {
    return new ClaudeSession(opts, sink, id, this.launcher, (limits) => {
      this.windows = limits;
    });
  }
}
