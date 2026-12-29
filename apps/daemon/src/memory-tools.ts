import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import {
  type MemorySuggestion,
  NoteKindSchema,
  type Thread,
  ViberError,
} from '@viber-desktop/contracts';
import {
  codeOf,
  currentNotes,
  describeNote,
  memorySource,
  type NoteProposal,
  noteProposal,
  searchKnowledge,
} from '@viber-desktop/memory';
import type { Request } from '@viber-desktop/policy';
import { z } from 'zod';
import { suggestions } from './proposals.js';
import type { RpcRouterDeps } from './rpc-router.js';
import { describeTools, TaskKeys, type ToolServer } from './tool-server.js';

// The name is reserved, like the one of the team tools.
export const MEMORY_SERVER = 'viber_desktop_memory';
const MAX_PENDING = 100;
const tools = {
  search_memory: {
    description:
      'Finds notes about this project: decisions, conventions, pitfalls, causes of earlier bugs, commands. ' +
      'Search before you change code that you do not know. A note says when its code has changed since. ' +
      'Without a query it returns the notes that apply everywhere.',
    input: z.object({
      query: z.string().max(500).default('').describe('What you are working on, in a few words'),
      path: z.string().max(500).optional().describe('A file or folder the notes should be about'),
    }),
  },
  propose_memory: {
    description:
      'Suggests one lasting note about this project for the person to accept. Use it for what the code does not show: ' +
      'why something is the way it is, a trap, the cause of a bug that was hard to find. ' +
      'If a note is out of date, suggest the corrected one and name the old text in "replaces". ' +
      'If the code of a note changed but the note still holds, suggest it again with the same words. ' +
      'No secrets, no progress reports.',
    input: z.object({
      text: z.string().trim().min(1).max(500).describe('One fact in one or two sentences'),
      kind: NoteKindSchema.default('fact'),
      place: z
        .string()
        .max(300)
        .optional()
        .describe('The code it is about: "src/order.ts" or "src/order.ts#total"'),
      reason: z.string().trim().min(1).max(300).describe('How you know, or why it matters'),
      replaces: z.string().trim().max(500).optional(),
    }),
  },
};
export const memoryPrompt = `This project keeps notes that people confirmed. Use \`search_memory\` of the \`${MEMORY_SERVER}\` tools (MCP) before you change code whose background you do not know. When you learn something lasting that the code does not show, suggest it with \`propose_memory\`; the person decides later. Do not mention either in your reply.`;

// Searching reads only, and a suggestion waits for the person anyway.
export const freeMemoryTool = (req: Request) =>
  req.kind === 'mcp_tool' && !!req.tool?.startsWith(`mcp__${MEMORY_SERVER}__`);

// `root` holds the notes and `workspace` the code they are compared with.
export function callMemory(
  root: string,
  workspace: string,
  name: string,
  args: unknown,
  propose: (proposal: NoteProposal) => unknown,
) {
  if (!Object.hasOwn(tools, name)) throw new ViberError('NOT_FOUND', `Unknown tool: ${name}`);
  const parsed = tools[name as keyof typeof tools].input.safeParse(args ?? {});
  if (!parsed.success)
    throw new ViberError(
      'VALIDATION',
      parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  if (name === 'propose_memory') {
    const { place, reason, ...note } = parsed.data as z.infer<typeof tools.propose_memory.input>;
    const proposal = { ...note, justification: reason, anchor: place };
    return propose(noteProposal(proposal, workspace));
  }
  const { query, path } = parsed.data as z.infer<typeof tools.search_memory.input>;
  const { context, knowledge } = memorySource(root);
  const read = codeOf(workspace);
  if (!query.trim() && !path) return { notes: currentNotes(context, read).split('\n') };
  const found = searchKnowledge(knowledge, { text: query, paths: path ? [path] : [] }, read);
  return { notes: found.map(describeNote) };
}
export const memoryTools = describeTools(tools);

type Context = Pick<RpcRouterDeps, 'storage' | 'eventStore' | 'orchestratorDeps'>;
export class Memories implements ToolServer {
  readonly name = MEMORY_SERVER;
  readonly path = '/mcp/memory';
  readonly tools = memoryTools;
  // Set once the server listens.
  baseUrl = '';
  private readonly keys = new TaskKeys();
  constructor(
    private readonly ctx: Context,
    private readonly inbox: string,
  ) {}
  server(thread: Thread) {
    return this.keys.config(this, this.baseUrl, thread.id, 60_000);
  }
  knows(key: string | undefined) {
    return !!this.keys.find(key);
  }
  caller(key: string | undefined) {
    const id = this.keys.find(key);
    const thread = id ? this.ctx.storage.getThread(id) : null;
    return thread && ['running', 'awaiting_approval'].includes(thread.status) ? thread : undefined;
  }
  async call(thread: Thread, name: string, args: unknown) {
    const project = this.ctx.storage.getProject(thread.projectId);
    if (!project) throw new ViberError('NOT_FOUND', 'Unknown project');
    return callMemory(project.rootPath, thread.workspace.path, name, args, (proposal) =>
      this.suggest(project.id, [proposal], { threadId: thread.id }),
    );
  }
  private async suggest(
    projectId: Thread['projectId'],
    all: NoteProposal[],
    from: { threadId?: Thread['id']; source?: string },
  ) {
    const { known, pending } = suggestions(this.ctx.storage, projectId);
    const proposals = all.filter((p) => !known.has(p.id));
    if (!proposals.length) return { recorded: false, reason: 'The person already has this note' };
    if (pending.size + proposals.length > MAX_PENDING)
      throw new ViberError('INVALID_STATE', 'Too many suggestions wait for the person');
    await this.ctx.eventStore.commit({
      events: [
        {
          streamId: projectId,
          ts: this.ctx.orchestratorDeps.now(),
          body: { type: 'memory.proposal', payload: { projectId, ...from, proposals } },
        },
      ],
      outbox: [],
    });
    return { recorded: true };
  }
  // The notes that wait for the person, with those that other programs left while this one was closed.
  async pending(projectId: Thread['projectId'], root: string): Promise<MemorySuggestion[]> {
    for (const { source, proposals } of takeInbox(this.inbox, root))
      await this.suggest(projectId, proposals, { source }).catch(() => {});
    return [...suggestions(this.ctx.storage, projectId).pending.values()];
  }
}

// Claude Code, Codex and Antigravity can use the notes outside Viber Desktop. Their server runs
// without this one, so what it suggests waits in a file.
const LetterSchema = z.object({ root: z.string(), source: z.string().max(60), note: z.unknown() });
const sameFolder = (path: string) => {
  let real = resolve(path);
  try {
    real = realpathSync.native(path);
  } catch {
    // It may be on a drive that is not there now.
  }
  return process.platform === 'win32' ? real.toLowerCase() : real;
};
export function leaveNote(inbox: string, root: string, source: string, note: NoteProposal) {
  appendFileSync(inbox, `${JSON.stringify({ root, source, note })}\n`, 'utf8');
  return { recorded: true };
}
function takeInbox(inbox: string, root: string) {
  if (!existsSync(inbox)) return [];
  // Moved first, so that nothing written meanwhile gets lost.
  const taken = `${inbox}.${randomUUID()}`;
  try {
    renameSync(inbox, taken);
  } catch {
    return [];
  }
  const own = sameFolder(root);
  const bySource = new Map<string, NoteProposal[]>();
  const rest: string[] = [];
  for (const line of readFileSync(taken, 'utf8').split('\n').filter(Boolean)) {
    try {
      const letter = LetterSchema.parse(JSON.parse(line));
      if (sameFolder(letter.root) !== own) {
        rest.push(line);
        continue;
      }
      // Any program of this account can write the file, so its content is checked again.
      const note = noteProposal(letter.note as NoteProposal, root);
      bySource.set(letter.source, [...(bySource.get(letter.source) ?? []), note]);
    } catch {
      // A damaged or refused line.
    }
  }
  if (rest.length) appendFileSync(inbox, `${rest.slice(-500).join('\n')}\n`, 'utf8');
  rmSync(taken, { force: true });
  return [...bySource].map(([source, proposals]) => ({ source, proposals }));
}
export const inboxPath = (homeDir: string) => join(homeDir, 'memory', 'inbox.jsonl');
