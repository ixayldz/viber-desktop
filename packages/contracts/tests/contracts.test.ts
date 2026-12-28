import { describe, expect, it } from 'vitest';
import {
  ApprovalDecisionSchema,
  ApprovalRequestSchema,
  ArtifactSchema,
  AutomationSchema,
  CheckpointSchema,
  CommentSchema,
  ContractReviewSchema,
  createPrefixedId,
  DiffFileSchema,
  DomainEventSchema,
  FeatureSchema,
  ItemSchema,
  JsonRpcRequestSchema,
  PolicyRuleSchema,
  ProjectSchema,
  ReviewerFindingsOutputSchema,
  RPC_METHOD_SCOPES,
  RunSchema,
  SprintEvalSchema,
  ThreadSchema,
  TurnSchema,
  toJsonRpcError,
  ViberError,
} from '../src/index.js';

describe('contracts schemas', () => {
  const now = 1765560000000;

  it('generates and validates prefixed ULID identifiers', () => {
    const prjId = createPrefixedId('prj', now);
    const thrId = createPrefixedId('thr', now);
    const trnId = createPrefixedId('trn', now);
    const itmId = createPrefixedId('itm', now);

    expect(prjId).toMatch(/^prj_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(thrId).toMatch(/^thr_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(trnId).toMatch(/^trn_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(itmId).toMatch(/^itm_[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('validates Project, Thread, Turn, Item, ApprovalRequest, and ApprovalDecision', () => {
    const projectId = createPrefixedId('prj', now);
    const threadId = createPrefixedId('thr', now);
    const turnId = createPrefixedId('trn', now);
    const itemId = createPrefixedId('itm', now);
    const approvalId = createPrefixedId('apr', now);

    const project = ProjectSchema.parse({
      id: projectId,
      name: 'viber-desktop-demo',
      rootPath: 'D:/repos/demo',
      createdAt: now,
    });
    expect(project.name).toBe('viber-desktop-demo');

    const thread = ThreadSchema.parse({
      id: threadId,
      projectId,
      role: null,
      origin: 'user',
      title: 'İlk thread',
      provider: 'mock',
      workspace: {
        mode: 'local',
        path: 'D:/repos/demo',
      },
      policy: 'supervised',
      network: 'off',
      status: 'idle',
      usage: { inputTokens: 10, outputTokens: 20 },
      createdAt: now,
      updatedAt: now,
    });
    expect(thread.status).toBe('idle');

    const turn = TurnSchema.parse({
      id: turnId,
      threadId,
      seq: 1,
      input: { text: 'Merhaba' },
      status: 'running',
      checkpointBefore: 'HEAD',
      startedAt: now,
    });
    expect(turn.seq).toBe(1);

    const item = ItemSchema.parse({
      id: itemId,
      threadId,
      turnId,
      seq: 1,
      status: 'completed',
      startedAt: now,
      completedAt: now + 50,
      type: 'command',
      command: 'pnpm test',
      cwd: 'D:/repos/demo',
      output: 'ok',
      exitCode: 0,
    });
    expect(item.type).toBe('command');

    const req = ApprovalRequestSchema.parse({
      id: approvalId,
      threadId,
      turnId,
      kind: 'command',
      summary: 'Run pnpm test',
      command: 'pnpm test',
      options: ['allow_once', 'allow_session', 'deny'],
      providerRef: { callId: '1' },
    });
    expect(req.kind).toBe('command');

    const decision = ApprovalDecisionSchema.parse({
      decision: 'allow_session',
      decidedBy: 'rule:allow-tests',
    });
    expect(decision.decidedBy).toBe('rule:allow-tests');
  });

  it('rejects invalid domain payloads and wrong ID prefixes', () => {
    const nowId = createPrefixedId('thr', now);
    expect(() =>
      ProjectSchema.parse({
        id: nowId, // wrong prefix!
        name: 'bad',
        rootPath: '/tmp/bad',
        createdAt: now,
      }),
    ).toThrow();

    expect(() =>
      ThreadSchema.parse({
        id: createPrefixedId('thr', now),
        projectId: createPrefixedId('prj', now),
        role: 'invalid-role',
        origin: 'user',
        title: 'Bad',
        provider: 'mock',
        workspace: { mode: 'local', path: '/tmp' },
        policy: 'supervised',
        network: 'off',
        status: 'idle',
        usage: {},
        createdAt: now,
        updatedAt: now,
      }),
    ).toThrow();

    expect(() =>
      ApprovalDecisionSchema.parse({
        decision: 'allow_once',
        decidedBy: 'unknown',
      }),
    ).toThrow();

    expect(() =>
      ItemSchema.parse({
        id: createPrefixedId('itm', now),
        threadId: createPrefixedId('thr', now),
        turnId: createPrefixedId('trn', now),
        seq: 1,
        status: 'started',
        startedAt: now,
        type: 'unknown_type',
      }),
    ).toThrow();
  });

  it('validates domain events, RPC requests, and ViberError mapping', () => {
    const projectId = createPrefixedId('prj', now);
    const event = DomainEventSchema.parse({
      seq: 1,
      streamId: projectId,
      streamVersion: 1,
      ts: now,
      type: 'project.added',
      payload: {
        id: projectId,
        name: 'demo',
        rootPath: '/tmp/demo',
        createdAt: now,
      },
    });
    expect(event.type).toBe('project.added');

    expect(() =>
      DomainEventSchema.parse({
        seq: -1,
        streamId: projectId,
        streamVersion: 1,
        ts: now,
        type: 'project.added',
        payload: {},
      }),
    ).toThrow();

    const rpc = JsonRpcRequestSchema.parse({
      jsonrpc: '2.0',
      id: 1,
      method: 'hello',
      params: { clientName: 'cli', protocolVersion: 1 },
    });
    expect(rpc.method).toBe('hello');
    expect(RPC_METHOD_SCOPES['approval.respond']).toBe('approve');

    const err = new ViberError('POLICY_DENIED', 'Blocked by rule', { ruleId: 'r1' });
    const mapped = toJsonRpcError(err);
    expect(mapped.data.viberCode).toBe('POLICY_DENIED');
    expect(mapped.data.details).toEqual({ ruleId: 'r1' });
  });

  it('validates checkpoint, diff, artifact, comment, automation, policy, and verify schemas', () => {
    const projectId = createPrefixedId('prj', now);
    const threadId = createPrefixedId('thr', now);
    const turnId = createPrefixedId('trn', now);

    expect(
      CheckpointSchema.parse({
        id: createPrefixedId('cpt', now),
        threadId,
        turnId,
        kind: 'before',
        ref: `refs/viber-desktop/checkpoints/${threadId}/1-before`,
        commitSha: 'abcdef1',
        createdAt: now,
      }).kind,
    ).toBe('before');

    expect(
      DiffFileSchema.parse({
        path: 'src/app.ts',
        status: 'modified',
        additions: 2,
        deletions: 1,
        binary: false,
        hunks: [
          {
            header: '@@ -1,2 +1,3 @@',
            oldStart: 1,
            oldLines: 2,
            newStart: 1,
            newLines: 3,
            lines: [' line1', '-old', '+new', '+added'],
          },
        ],
      }).hunks,
    ).toHaveLength(1);

    expect(
      ArtifactSchema.parse({
        id: createPrefixedId('art', now),
        threadId,
        kind: 'plan',
        title: 'plan.md',
        path: 'plan.md',
        mime: 'text/markdown',
        size: 120,
        createdAt: now,
      }).kind,
    ).toBe('plan');

    expect(
      CommentSchema.parse({
        id: createPrefixedId('cmt', now),
        threadId,
        targetType: 'diff',
        path: 'src/app.ts',
        startLine: 1,
        endLine: 3,
        body: 'Bunu kontrol et',
        author: 'reviewer:claude',
        severity: 'major',
        status: 'draft',
        createdAt: now,
      }).author,
    ).toBe('reviewer:claude');

    expect(
      RunSchema.parse({
        id: createPrefixedId('run', now),
        projectId,
        kind: 'pipeline',
        state: 'planning',
        config: {},
        data: {},
        createdAt: now,
        updatedAt: now,
      }).kind,
    ).toBe('pipeline');

    expect(
      AutomationSchema.parse({
        id: createPrefixedId('aut', now),
        projectId,
        name: 'Sabah kontrolü',
        schedule: '30 8 * * *',
        timezone: 'Europe/Istanbul',
        kind: 'new_thread',
        provider: 'mock',
        policyMode: 'auto_edits',
        prompt: 'Testleri kontrol et',
      }).enabled,
    ).toBe(true);

    expect(
      PolicyRuleSchema.parse({
        id: 'allow-tests',
        kind: 'command',
        match: 'glob:pnpm test*',
        decision: 'allow',
      }).decision,
    ).toBe('allow');

    expect(
      FeatureSchema.parse({
        id: 'F1',
        title: 'Login',
        description: 'User logs in',
        acceptance: ['Shows dashboard'],
        sprint: 1,
        status: 'todo',
      }).sprint,
    ).toBe(1);

    expect(
      SprintEvalSchema.parse({
        sprint: 1,
        verdict: 'pass',
        criteria: [{ featureId: 'F1', text: 'Shows dashboard', result: 'pass', evidence: 'ok' }],
        bugs: [],
        checks: [{ command: 'pnpm test', exitCode: 0 }],
        summary: 'All passed',
      }).verdict,
    ).toBe('pass');

    expect(ContractReviewSchema.parse({ approved: true, changes: [] }).approved).toBe(true);
    expect(ReviewerFindingsOutputSchema.parse({ findings: [] }).findings).toEqual([]);

    expect(() =>
      CommentSchema.parse({
        id: createPrefixedId('cmt', now),
        threadId,
        targetType: 'diff',
        body: 'bad author',
        author: 'unknown',
        status: 'draft',
        createdAt: now,
      }),
    ).toThrow();
  });
});
