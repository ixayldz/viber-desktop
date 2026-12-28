import { ApprovalKindSchema, PlanStepSchema } from '@viber-desktop/contracts';
import { z } from 'zod';

const MessageStepSchema = z.object({
  type: z.literal('message'),
  text: z.string(),
  delayMs: z.number().int().nonnegative().optional(),
  chunkSize: z.number().int().positive().optional(),
});

const ReasoningStepSchema = z.object({
  type: z.literal('reasoning'),
  text: z.string(),
  delayMs: z.number().int().nonnegative().optional(),
  chunkSize: z.number().int().positive().optional(),
});

const CommandStepSchema = z.object({
  type: z.literal('command'),
  command: z.string(),
  output: z.string(),
  exitCode: z.number().int().optional(),
  delayMs: z.number().int().nonnegative().optional(),
});

const WriteFileStepSchema = z.object({
  type: z.literal('writeFile'),
  path: z.string(),
  content: z.string(),
  kind: z.enum(['add', 'modify', 'delete']).optional(),
  delayMs: z.number().int().nonnegative().optional(),
});

const PlanStepActionSchema = z.object({
  type: z.literal('plan'),
  steps: z.array(PlanStepSchema),
  delayMs: z.number().int().nonnegative().optional(),
});

const UsageStepSchema = z.object({
  type: z.literal('usage'),
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  cachedTokens: z.number().int().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
  contextPercent: z.number().min(0).max(100).optional(),
});

const FailStepSchema = z.object({
  type: z.literal('fail'),
  message: z.string(),
  retryable: z.boolean().optional(),
});

const SleepStepSchema = z.object({
  type: z.literal('sleep'),
  ms: z.number().int().nonnegative(),
});

// Calls a tool of the first MCP server of the session, like a real model would.
const ToolStepSchema = z.object({
  type: z.literal('tool'),
  tool: z.string(),
  input: z.record(z.string(), z.unknown()).default({}),
});

export type MockStep =
  | z.infer<typeof MessageStepSchema>
  | z.infer<typeof ReasoningStepSchema>
  | z.infer<typeof CommandStepSchema>
  | z.infer<typeof WriteFileStepSchema>
  | z.infer<typeof PlanStepActionSchema>
  | z.infer<typeof UsageStepSchema>
  | z.infer<typeof FailStepSchema>
  | z.infer<typeof SleepStepSchema>
  | z.infer<typeof ToolStepSchema>
  | {
      type: 'approval';
      kind: z.infer<typeof ApprovalKindSchema>;
      summary: string;
      command?: string;
      paths?: string[];
      onAllow: MockStep[];
      onDeny: MockStep[];
    };

export const MockStepSchema: z.ZodType<MockStep> = z.lazy(() =>
  z.discriminatedUnion('type', [
    MessageStepSchema,
    ReasoningStepSchema,
    CommandStepSchema,
    WriteFileStepSchema,
    PlanStepActionSchema,
    UsageStepSchema,
    FailStepSchema,
    SleepStepSchema,
    ToolStepSchema,
    z.object({
      type: z.literal('approval'),
      kind: ApprovalKindSchema,
      summary: z.string(),
      command: z.string().optional(),
      paths: z.array(z.string()).optional(),
      onAllow: z.array(MockStepSchema),
      onDeny: z.array(MockStepSchema),
    }),
  ]),
);

export const MockScenarioSchema = z.object({
  name: z.string().min(1),
  steps: z.array(MockStepSchema),
});

export type MockScenario = z.infer<typeof MockScenarioSchema>;

export const BUILTIN_ECHO_SCENARIO: MockScenario = {
  name: 'echo',
  steps: [
    {
      type: 'reasoning',
      text: 'İstek inceleniyor ve yanıt hazırlanıyor.',
      delayMs: 10,
      chunkSize: 20,
    },
    {
      type: 'message',
      text: 'Mock yanıt: {{prompt}}',
      delayMs: 15,
      chunkSize: 8,
    },
    {
      type: 'usage',
      inputTokens: 42,
      outputTokens: 24,
      costUsd: 0.0002,
      contextPercent: 1,
    },
  ],
};
