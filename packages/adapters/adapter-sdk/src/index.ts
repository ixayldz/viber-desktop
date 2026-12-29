import type {
  AdapterCapabilities,
  ApprovalDecision,
  ApprovalRequest,
  ItemBody,
  ModelInfo,
  NetworkMode,
  PlanStep,
  PolicyMode,
  ProviderCommand,
  ProviderId,
  ReasoningEffort,
  SandboxStatus,
  Usage,
  UsageWindow,
  UserInput,
} from '@viber-desktop/contracts';

export type {
  AdapterCapabilities,
  ApprovalDecision,
  ApprovalRequest,
  ItemBody,
  ModelInfo,
  NetworkMode,
  PlanStep,
  PolicyMode,
  ProviderCommand,
  ProviderId,
  ReasoningEffort,
  Usage,
  UserInput,
} from '@viber-desktop/contracts';

export interface EffectivePolicy {
  mode: PolicyMode;
  network: NetworkMode;
  workspacePath: string;
  readOnly: boolean;
}

export type McpServerConfig =
  | {
      name: string;
      command: string;
      args?: string[];
      env?: Record<string, string>;
    }
  | {
      name: string;
      url: string;
      headers?: Record<string, string>;
      // Longest time one tool call may take. Waiting for a worker outlasts the usual limits.
      timeoutMs?: number;
    };

export interface SessionOptions {
  threadId: string;
  cwd: string;
  model?: string;
  reasoningEffort?: ReasoningEffort;
  policy: EffectivePolicy;
  systemPromptAppend: string;
  mcpServers: McpServerConfig[];
  // False for pipeline, arena and review roles: nobody waits there to answer a question.
  interactive?: boolean;
  // True for the lead of a team: work goes to the chosen members, not to agents of the CLI itself.
  team?: boolean;
  env: Record<string, string>;
  rawLogPath?: string;
}

export interface ResolvedInput {
  turnId: string;
  text: string;
  // Context that belongs before the text. Kept apart because a command only works at the start.
  preface?: string;
  rawInput: UserInput;
  imagePaths: string[];
  mentionPaths: string[];
  planOnly: boolean;
}

// Base64, as the MCP protocol sends it.
export interface ToolImage {
  data: string;
  mimeType: string;
}
export type AdapterEvent =
  | { type: 'providerSession'; providerSessionId: string }
  | { type: 'itemStarted'; itemId: string; body: ItemBody }
  | {
      type: 'itemDelta';
      itemId: string;
      field: 'text' | 'output';
      append: string;
    }
  | {
      type: 'itemCompleted';
      itemId: string;
      status?: 'completed' | 'failed';
      body: ItemBody;
      images?: ToolImage[];
    }
  | { type: 'plan'; steps: PlanStep[] }
  | { type: 'usage'; usage: Usage }
  | { type: 'diffHint' }
  | { type: 'notice'; level: 'info' | 'warn'; text: string }
  | {
      type: 'turnCompleted';
      status: 'completed' | 'interrupted' | 'failed';
      usage?: Usage;
      error?: string;
    }
  | { type: 'error'; message: string; retryable: boolean };

export type AdapterApprovalRequest = Omit<ApprovalRequest, 'id' | 'threadId' | 'turnId'>;

// `command` replaces the requested one. Only adapters that say so get it.
export type SinkDecision = ApprovalDecision & { command?: string };
export interface AdapterSink {
  emit(event: AdapterEvent): void;
  requestApproval(req: AdapterApprovalRequest): Promise<SinkDecision>;
  raw(direction: 'in' | 'out', payload: unknown): void;
}

export interface ProviderSession {
  readonly providerSessionId: string;
  sendTurn(input: ResolvedInput): Promise<void>;
  // Starts the CLI ahead of a message. Costs no tokens and may be called at any time.
  warm?(): void;
  steer?(input: ResolvedInput): Promise<void>;
  interrupt(): Promise<void>;
  updatePolicy(policy: EffectivePolicy): Promise<void>;
  dispose(): Promise<void>;
}

export interface ProviderDetectResult {
  installed: boolean;
  version?: string;
  authenticated: boolean | null;
  hint?: string;
}

// Runs the commands of one task without internet and with writes limited to its folder.
export interface CommandSandbox {
  // False when one of the programs cannot be started inside.
  has(programs: string[]): Promise<boolean>;
  run(
    command: string,
    onOutput: (text: string) => void,
    signal?: AbortSignal,
  ): Promise<number | undefined>;
  close(): Promise<void>;
}
export interface SandboxProvider {
  state(): Promise<SandboxStatus['state']>;
  // Asks the person for administrator rights in a window of the system.
  setUp(): Promise<void>;
  // Fails when the limits do not hold. The private file must not be readable inside.
  open(cwd: string, privateFile: string): Promise<CommandSandbox>;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly sandbox?: SandboxProvider;
  register?(): void;
  detect(): Promise<ProviderDetectResult>;
  capacity?(): Promise<{ authenticated: boolean | null; remainingPercent: number | null }>;
  // How much of the subscription is used. Empty when the provider has not said yet.
  limits?(): Promise<UsageWindow[]>;
  listModels(ctx?: { acpAgent?: string }): Promise<ModelInfo[]>;
  // Skills and saved prompts that a message in this folder may start with.
  listCommands?(cwd: string): Promise<ProviderCommand[]>;
  capabilities(ctx?: { acpAgent?: string }): AdapterCapabilities;
  start(opts: SessionOptions, sink: AdapterSink): Promise<ProviderSession>;
  resume(
    providerSessionId: string,
    opts: SessionOptions,
    sink: AdapterSink,
  ): Promise<ProviderSession>;
  // Adds an MCP server to the person's own settings of this program, or removes it.
  connectTools?(name: string, command?: string[]): Promise<boolean>;
  oneShot?(
    prompt: string,
    opts: { cwd: string; model?: string; env?: Record<string, string> },
  ): Promise<string>;
}
export * from './forms.js';
export * from './native.js';

// What the model is told about a refusal where the protocol has no field for the reason.
export function refusalNote(request: AdapterApprovalRequest, decision: ApprovalDecision): string {
  const { decidedBy, feedback } = decision;
  if (decision.decision !== 'deny' || !feedback || decidedBy === 'mode') return '';
  return `This step was refused: ${request.command ?? request.summary}\nInstead: ${feedback}`;
}
