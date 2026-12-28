import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type {
  AdapterSink,
  EffectivePolicy,
  ProviderAdapter,
  ProviderDetectResult,
  ProviderSession,
  ResolvedInput,
  SessionOptions,
} from '@viber-desktop/adapter-sdk';
import {
  type AdapterCapabilities,
  createPrefixedId,
  type ModelInfo,
  type Usage,
} from '@viber-desktop/contracts';
import {
  BUILTIN_ECHO_SCENARIO,
  type MockScenario,
  MockScenarioSchema,
  type MockStep,
} from './scenario.js';

export interface MockAdapterOptions {
  scenariosDir?: string;
  oneShotHandler?: (prompt: string) => string | Promise<string>;
}

function extractScenarioName(text: string): string {
  const match = text.match(/#scenario:([a-zA-Z0-9_-]+)/);
  return match?.[1] ?? 'echo';
}

function stripScenarioTag(text: string): string {
  return text.replace(/#scenario:[a-zA-Z0-9_-]+/g, '').trim();
}

function chunkString(text: string, size: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) {
    chunks.push(text.slice(i, i + size));
  }
  return chunks.length > 0 ? chunks : [''];
}

function resolveInsideWorkspace(cwd: string, targetPath: string): string {
  const base = resolve(cwd);
  const abs = isAbsolute(targetPath) ? resolve(targetPath) : resolve(base, targetPath);
  const rel = relative(base, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Path escapes workspace: ${targetPath}`);
  }
  return abs;
}

class MockSession implements ProviderSession {
  readonly providerSessionId: string;
  private policy: EffectivePolicy;
  private interrupted = false;
  private runningTurn = false;
  private abortWaiters: Array<() => void> = [];
  private steeredMessages: string[] = [];
  private lastTurnUsage: Usage | undefined;

  constructor(
    providerSessionId: string,
    private readonly opts: SessionOptions,
    private readonly sink: AdapterSink,
    private readonly loadScenario: (name: string) => MockScenario,
  ) {
    this.providerSessionId = providerSessionId;
    this.policy = opts.policy;
  }

  private sleep(ms: number): Promise<void> {
    if (ms <= 0 || this.interrupted) {
      return Promise.resolve();
    }
    return new Promise((resolveSleep) => {
      const timer = setTimeout(() => {
        this.abortWaiters = this.abortWaiters.filter((fn) => fn !== wake);
        resolveSleep();
      }, ms);
      const wake = () => {
        clearTimeout(timer);
        resolveSleep();
      };
      this.abortWaiters.push(wake);
    });
  }

  async sendTurn(input: ResolvedInput): Promise<void> {
    this.interrupted = false;
    this.runningTurn = true;
    this.steeredMessages = [];
    this.lastTurnUsage = undefined;

    const scenarioName = extractScenarioName(input.text);
    const scenario = this.loadScenario(scenarioName);
    const cleanPrompt = stripScenarioTag(input.text) || input.text;

    this.sink.raw('in', { type: 'sendTurn', scenarioName, text: input.text });

    try {
      await this.executeSteps(scenario.steps, cleanPrompt);

      if (this.steeredMessages.length > 0 && !this.interrupted) {
        const steerItemId = createPrefixedId('itm');
        const steerText = `Yönlendirme uygulandı: ${this.steeredMessages.join(' | ')}`;
        this.sink.emit({
          type: 'itemStarted',
          itemId: steerItemId,
          body: { type: 'agent_message', text: '' },
        });
        this.sink.emit({
          type: 'itemDelta',
          itemId: steerItemId,
          field: 'text',
          append: steerText,
        });
        this.sink.emit({
          type: 'itemCompleted',
          itemId: steerItemId,
          body: { type: 'agent_message', text: steerText },
        });
      }

      if (this.interrupted) {
        this.sink.emit({
          type: 'turnCompleted',
          status: 'interrupted',
          usage: this.lastTurnUsage,
        });
      } else {
        this.sink.emit({
          type: 'turnCompleted',
          status: 'completed',
          usage: this.lastTurnUsage,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.sink.emit({ type: 'error', message: msg, retryable: false });
      this.sink.emit({
        type: 'turnCompleted',
        status: 'failed',
        error: msg,
        usage: this.lastTurnUsage,
      });
    } finally {
      this.runningTurn = false;
    }
  }

  private async executeSteps(steps: MockStep[], prompt: string): Promise<void> {
    for (const step of steps) {
      if (this.interrupted) {
        return;
      }

      switch (step.type) {
        case 'sleep': {
          await this.sleep(step.ms);
          break;
        }
        case 'reasoning': {
          const itemId = createPrefixedId('itm');
          const text = step.text.replaceAll('{{prompt}}', prompt);
          this.sink.emit({
            type: 'itemStarted',
            itemId,
            body: { type: 'reasoning', text: '' },
          });
          const chunks = chunkString(text, step.chunkSize ?? 12);
          for (const chunk of chunks) {
            if (this.interrupted) {
              this.sink.emit({
                type: 'itemCompleted',
                itemId,
                status: 'failed',
                body: { type: 'reasoning', text },
              });
              return;
            }
            if (step.delayMs) await this.sleep(step.delayMs);
            if (this.interrupted) return;
            this.sink.emit({ type: 'itemDelta', itemId, field: 'text', append: chunk });
          }
          this.sink.emit({
            type: 'itemCompleted',
            itemId,
            body: { type: 'reasoning', text },
          });
          break;
        }
        case 'message': {
          const itemId = createPrefixedId('itm');
          const text = step.text.replaceAll('{{prompt}}', prompt);
          let accumulated = '';
          this.sink.emit({
            type: 'itemStarted',
            itemId,
            body: { type: 'agent_message', text: '' },
          });
          const chunks = chunkString(text, step.chunkSize ?? 12);
          for (const chunk of chunks) {
            if (this.interrupted) {
              this.sink.emit({
                type: 'itemCompleted',
                itemId,
                status: 'failed',
                body: { type: 'agent_message', text: accumulated },
              });
              return;
            }
            if (step.delayMs) await this.sleep(step.delayMs);
            if (this.interrupted) {
              this.sink.emit({
                type: 'itemCompleted',
                itemId,
                status: 'failed',
                body: { type: 'agent_message', text: accumulated },
              });
              return;
            }
            accumulated += chunk;
            this.sink.emit({ type: 'itemDelta', itemId, field: 'text', append: chunk });
          }
          this.sink.emit({
            type: 'itemCompleted',
            itemId,
            body: { type: 'agent_message', text: accumulated },
          });
          break;
        }
        case 'command': {
          const itemId = createPrefixedId('itm');
          const exitCode = step.exitCode ?? 0;
          this.sink.emit({
            type: 'itemStarted',
            itemId,
            body: {
              type: 'command',
              command: step.command,
              cwd: this.opts.cwd,
              output: '',
            },
          });
          if (step.delayMs) await this.sleep(step.delayMs);
          if (this.interrupted) return;
          this.sink.emit({
            type: 'itemDelta',
            itemId,
            field: 'output',
            append: step.output,
          });
          this.sink.emit({
            type: 'itemCompleted',
            itemId,
            status: exitCode === 0 ? 'completed' : 'failed',
            body: {
              type: 'command',
              command: step.command,
              cwd: this.opts.cwd,
              output: step.output,
              exitCode,
            },
          });
          break;
        }
        case 'writeFile': {
          if (this.policy.readOnly) {
            throw new Error('Write blocked in read_only policy mode');
          }
          const itemId = createPrefixedId('itm');
          const kind = step.kind ?? 'modify';
          const change = { path: step.path, kind };
          this.sink.emit({
            type: 'itemStarted',
            itemId,
            body: { type: 'file_change', changes: [change] },
          });
          if (step.delayMs) await this.sleep(step.delayMs);
          if (this.interrupted) return;

          const target = resolveInsideWorkspace(this.opts.cwd, step.path);
          if (kind === 'delete') {
            rmSync(target, { force: true });
          } else {
            mkdirSync(dirname(target), { recursive: true });
            writeFileSync(target, step.content, 'utf8');
          }

          this.sink.emit({
            type: 'itemCompleted',
            itemId,
            body: { type: 'file_change', changes: [change] },
          });
          this.sink.emit({ type: 'diffHint' });
          break;
        }
        case 'plan': {
          if (step.delayMs) await this.sleep(step.delayMs);
          if (this.interrupted) return;
          this.sink.emit({ type: 'plan', steps: step.steps });
          break;
        }
        case 'approval': {
          const decision = await this.sink.requestApproval({
            kind: step.kind,
            summary: step.summary,
            ...(step.command ? { command: step.command } : {}),
            ...(step.paths ? { paths: step.paths } : {}),
            options: ['allow_once', 'allow_session', 'deny'],
            providerRef: { mock: true },
          });
          if (this.interrupted) return;
          if (decision.decision === 'deny') {
            const fb = decision.feedback ? ` (${decision.feedback})` : '';
            await this.executeSteps(step.onDeny, `${prompt}${fb}`);
          } else {
            await this.executeSteps(step.onAllow, prompt);
          }
          break;
        }
        case 'usage': {
          const usage: Usage = {
            ...(step.inputTokens !== undefined ? { inputTokens: step.inputTokens } : {}),
            ...(step.outputTokens !== undefined ? { outputTokens: step.outputTokens } : {}),
            ...(step.cachedTokens !== undefined ? { cachedTokens: step.cachedTokens } : {}),
            ...(step.costUsd !== undefined ? { costUsd: step.costUsd } : {}),
            ...(step.contextPercent !== undefined ? { contextPercent: step.contextPercent } : {}),
          };
          this.lastTurnUsage = usage;
          this.sink.emit({ type: 'usage', usage });
          break;
        }
        case 'tool': {
          const server = this.opts.mcpServers[0];
          if (!server || !('url' in server)) throw new Error('No MCP server');
          const itemId = createPrefixedId('itm');
          const body = {
            type: 'tool_call' as const,
            server: server.name,
            tool: step.tool,
            input: step.input,
            readOnly: false,
          };
          this.sink.emit({ type: 'itemStarted', itemId, body });
          const res = await fetch(server.url, {
            method: 'POST',
            headers: { ...server.headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name: step.tool, arguments: step.input },
            }),
          });
          const { result } = (await res.json()) as {
            result: { content: Array<{ text: string }>; isError: boolean };
          };
          const output = result.content[0]?.text ?? '';
          this.sink.emit({
            type: 'itemCompleted',
            itemId,
            status: result.isError ? 'failed' : 'completed',
            body: { ...body, output },
          });
          if (result.isError) throw new Error(output);
          break;
        }
        case 'fail': {
          throw new Error(step.message);
        }
      }
    }
  }

  async steer(input: ResolvedInput): Promise<void> {
    if (this.runningTurn) {
      this.steeredMessages.push(input.text);
    }
  }

  async interrupt(): Promise<void> {
    this.interrupted = true;
    const waiters = this.abortWaiters.splice(0);
    for (const wake of waiters) {
      wake();
    }
  }

  async updatePolicy(policy: EffectivePolicy): Promise<void> {
    this.policy = policy;
  }

  async dispose(): Promise<void> {
    await this.interrupt();
  }
}

export class MockAdapter implements ProviderAdapter {
  readonly id = 'mock' as const;

  constructor(private readonly options: MockAdapterOptions = {}) {}

  async detect(): Promise<ProviderDetectResult> {
    return {
      installed: true,
      version: '1.0.0-mock',
      authenticated: true,
      hint: 'Yerleşik test adaptörü',
    };
  }

  async listCommands() {
    return [{ name: 'greet', description: 'Selam verir', hint: '[isim]' }];
  }

  async listModels(): Promise<ModelInfo[]> {
    return [
      {
        id: 'mock-fast',
        label: 'Mock Fast',
        provider: 'mock',
        supportsReasoningEffort: true,
      },
      {
        id: 'mock-reasoning',
        label: 'Mock Reasoning',
        provider: 'mock',
        supportsReasoningEffort: true,
      },
    ];
  }

  capabilities(): AdapterCapabilities {
    return {
      steer: true,
      interrupt: true,
      resume: true,
      images: true,
      reasoningEffort: true,
      planMode: true,
      nativeSubagents: true,
      enforcesNetworkOff: true,
      enforcesSandbox: true,
      canInterceptAllTools: true,
    };
  }

  private loadScenario(name: string): MockScenario {
    if (this.options.scenariosDir) {
      const candidate = join(this.options.scenariosDir, `${name}.json`);
      if (existsSync(candidate)) {
        const raw = JSON.parse(readFileSync(candidate, 'utf8')) as unknown;
        return MockScenarioSchema.parse(raw);
      }
    }
    if (name === 'slow') {
      return {
        name: 'slow',
        steps: [
          {
            type: 'message',
            text: 'Yavaş akan yanıt: birinci parça, ikinci parça, üçüncü parça, dördüncü parça, beşinci parça.',
            delayMs: 120,
            chunkSize: 6,
          },
          { type: 'usage', inputTokens: 100, outputTokens: 50, costUsd: 0.001 },
        ],
      };
    }
    return BUILTIN_ECHO_SCENARIO;
  }

  async start(opts: SessionOptions, sink: AdapterSink): Promise<ProviderSession> {
    const sessionId = `mock_${opts.threadId}`;
    sink.emit({ type: 'providerSession', providerSessionId: sessionId });
    return new MockSession(sessionId, opts, sink, (name) => this.loadScenario(name));
  }

  async resume(
    providerSessionId: string,
    opts: SessionOptions,
    sink: AdapterSink,
  ): Promise<ProviderSession> {
    sink.emit({ type: 'providerSession', providerSessionId });
    return new MockSession(providerSessionId, opts, sink, (name) => this.loadScenario(name));
  }

  async oneShot(prompt: string): Promise<string> {
    if (this.options.oneShotHandler) {
      return await this.options.oneShotHandler(prompt);
    }
    return `chore: mock one-shot response (${prompt.slice(0, 40)})`;
  }
}
