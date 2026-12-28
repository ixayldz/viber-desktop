import { isAbsolute, relative, resolve } from 'node:path';
import type { PolicyRule } from '@viber-desktop/contracts';
import { isBrowserCode, onlyLooks } from './browser.js';
import {
  changedDirectory,
  commandParts,
  commandPattern,
  isFileWork,
  isReadOnly,
} from './commands.js';
import type { Request, Rule } from './index.js';

export interface Match {
  id: string;
  decision: Rule;
  // The part of the command, the path, the host or the tool that matched.
  subject: string;
  reason?: string;
}
export interface Verdict {
  decision?: Rule;
  matches: Match[];
}
const READ_ONLY = 'builtin-readonly-commands';
const FILE_WORK = 'builtin-file-commands';
const BROWSER = 'builtin-browser-view';

function globSource(glob: string, isPath: boolean) {
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === '?') source += isPath ? '[^/]' : '.';
    else if (c !== '*') source += c.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
    else if (!isPath) source += '.*';
    else if (glob[i + 1] !== '*') source += '[^/]*';
    else {
      i++;
      if (glob[i + 1] === '/') {
        i++;
        source += '(?:.*/)?';
      } else source += '.*';
    }
  }
  return source;
}
// Throws on a pattern that cannot be read, so a mistake is noticed when the rule is loaded.
export function compile(rule: Pick<PolicyRule, 'match' | 'decision' | 'kind'>) {
  const [, type, text = ''] = /^(glob|regex|exact):([\s\S]+)$/.exec(rule.match) ?? [];
  const isPath = rule.kind.split('|').some((k) => k.startsWith('file_'));
  // A rule that restricts also covers other spellings. One that allows does not.
  const flags = isPath || rule.decision !== 'allow' ? 'is' : 's';
  if (type === 'exact') return (subject: string) => subject === text;
  if (type === 'regex') {
    const pattern = new RegExp(text, flags);
    return (subject: string) => pattern.test(subject);
  }
  if (type !== 'glob') throw new Error('A rule starts with glob:, regex: or exact:');
  // `pnpm test *` also covers the command without arguments.
  const open = !isPath && text.endsWith(' *');
  const source = globSource(open ? text.slice(0, -2) : text, isPath) + (open ? '(?: .*)?' : '');
  const pattern = new RegExp(`^(?:${source})$`, flags);
  return (subject: string) => pattern.test(subject);
}

export function hostOf(input: unknown) {
  const url = (input as { url?: unknown } | undefined)?.url;
  return typeof url === 'string' ? URL.parse(url)?.host || undefined : undefined;
}
function subjects(req: Request, root: string): string[] {
  if (req.kind === 'file_read' || req.kind === 'file_write')
    return (req.paths ?? []).map((path) => {
      const full = resolve(root, path);
      const rel = relative(root, full);
      return (isAbsolute(rel) || rel.startsWith('..') ? full : rel).replaceAll('\\', '/');
    });
  if (req.kind === 'network') return [hostOf(req.input)].filter((h) => h !== undefined);
  if (req.kind === 'mcp_tool') return req.tool ? [req.tool] : [];
  return [];
}
// Deny goes before ask, and ask before allow. A command is allowed only when each part of it is.
export function evaluateRules(
  req: Request,
  rules: PolicyRule[],
  root: string,
  editing = false,
): Verdict {
  const active = rules
    .filter((rule) => rule.kind.split('|').includes(req.kind))
    .map((rule) => ({ rule, test: compile(rule) }));
  const matches: Match[] = [];
  const find = (subject: string, decisions: Rule[], exact = false) => {
    const found = active.filter(
      ({ rule, test }) =>
        decisions.includes(rule.decision) &&
        (!exact || rule.match.startsWith('exact:')) &&
        test(subject),
    );
    for (const { rule } of found)
      matches.push({ id: rule.id, decision: rule.decision, subject, reason: rule.reason });
    return found.length > 0;
  };
  const decide = (allowed: boolean): Verdict => {
    const decision = (['deny', 'ask'] as const).find((d) => matches.some((m) => m.decision === d));
    return { decision: decision ?? (allowed ? 'allow' : undefined), matches };
  };
  if (req.kind !== 'command') {
    const all = subjects(req, root);
    for (const subject of all) find(subject, ['deny', 'ask']);
    if (isBrowserCode(req))
      matches.push({
        id: 'builtin-browser-code',
        decision: 'deny',
        subject: req.tool ?? '',
        reason: 'Use browser_evaluate or the other browser tools instead.',
      });
    const allowed = all.map((subject) => find(subject, ['allow']));
    if (onlyLooks(req)) {
      matches.push({ id: BROWSER, decision: 'allow', subject: req.tool ?? '' });
      return decide(true);
    }
    return decide(allowed.length > 0 && allowed.every(Boolean));
  }
  const command = req.command?.trim() ?? '';
  if (!command) return { matches };
  const parts = commandParts(command);
  find(command, ['deny', 'ask']);
  for (const part of parts ?? []) if (part.text !== command) find(part.text, ['deny', 'ask']);
  let cwd = resolve(root, req.cwd ?? root);
  const start = relative(root, cwd);
  if (isAbsolute(start) || start.startsWith('..')) return decide(false);
  if (find(command, ['allow'], true)) return decide(true);
  let allowed = Boolean(parts);
  for (const part of parts ?? []) {
    const next = changedDirectory(part, cwd, root);
    if (next !== undefined) cwd = next;
    else if (isReadOnly(part, cwd, root))
      matches.push({ id: READ_ONLY, decision: 'allow', subject: part.text });
    else if (editing && isFileWork(part, cwd, root))
      matches.push({ id: FILE_WORK, decision: 'allow', subject: part.text });
    else if (!find(part.text, ['allow'])) allowed = false;
  }
  return decide(allowed);
}
// What "always allow in this project" would save. Empty when a repeat could not be recognized.
export function suggestRules(
  req: Request,
  root: string,
): Array<Pick<PolicyRule, 'kind' | 'match'>> {
  if (req.kind === 'network' || req.kind === 'mcp_tool')
    return subjects(req, root).map((subject) => ({ kind: req.kind, match: `exact:${subject}` }));
  if (req.kind !== 'command') return [];
  let cwd = resolve(root, req.cwd ?? root);
  const patterns = new Set<string>();
  for (const part of commandParts(req.command?.trim() ?? '') ?? []) {
    const next = changedDirectory(part, cwd, root);
    if (next !== undefined) cwd = next;
    else if (!isReadOnly(part, cwd, root)) patterns.add(commandPattern(part));
  }
  return [...patterns].map((match) => ({ kind: 'command', match }));
}
