import { isAbsolute, relative, resolve } from 'node:path';
import type { ApprovalRequest, NetworkMode, PolicyMode } from '@viber-desktop/contracts';
import { hostOf } from './rules.js';

export { type Plan, planCommand, withoutMark } from './automatic.js';
export { BROWSER_SERVER, browserRequest } from './browser.js';
export { compile, evaluateRules, type Match, suggestRules, type Verdict } from './rules.js';
export type Rule = 'deny' | 'ask' | 'allow';
export type Request = Omit<ApprovalRequest, 'id' | 'threadId' | 'turnId'>;

export interface Guard {
  id: string;
  reason: string;
}
// Keys and sign-ins, those of the model providers and GitHub included.
const secrets = [
  String.raw`\.aws|\.ssh|id_(?:rsa|ed25519|ecdsa)[^\\/\s"']*`,
  String.raw`\.git-credentials|[._]netrc|\.codex[\\/]+auth\.json|\.claude[\\/]+\.credentials\.json`,
  String.raw`\.gemini[\\/]+oauth_creds\.json|(?:gh|GitHub CLI)[\\/]+hosts\.yml`,
  String.raw`\.viber-desktop[\\/]+(?:viber-desktop\.db[^\\/\s"']*|local-token|vapid\.json|policy\.jsonc)`,
].join('|');
const secretInCommand = new RegExp(`(?:^|[\\s"'=:\\\\/])(?:${secrets})(?=[\\\\/\\s"');|&]|$)`, 'i');
const secretPath = new RegExp(`(?:^|[\\\\/])(?:${secrets})(?:[\\\\/]|$)`, 'i');
const removers = /^(?:.*[\\/])?(rm|rmdir|rd|del|erase|remove-item|ri)(?:\.exe)?$/i;
function isRoot(word: string) {
  const path = word.replace(/[\\/]+/g, '/').replace(/\/(?:\*|\.)?$/, '');
  return /^(?:~|\$\{?HOME\}?|\$env:USERPROFILE|%USERPROFILE%|\/root|[a-z]:|\/[a-z]|(?:[a-z]:|\/[a-z])?\/(?:home|users)(?:\/[^/]+)?)?$/i.test(
    path,
  );
}
// Catches destructive mistakes before a person is asked. It is not a sandbox: anything it
// does not recognize still needs approval.
export function commandGuard(command: string): Guard | undefined {
  if (secretInCommand.test(command))
    return { id: 'builtin-secrets-read', reason: 'Credential files are off limits.' };
  for (const segment of command.split(/[&|;()`\r\n]+/)) {
    const words = segment
      .split(/\s+/)
      .map((w) => w.replace(/["']/g, ''))
      .filter(Boolean);
    const at = words.findIndex((w) => removers.test(w));
    if (at >= 0) {
      // For cmd.exe commands /s and /q are switches. For rm they are Git Bash drive roots.
      const dos = removers.exec(words[at] ?? '')?.[1]?.toLowerCase() !== 'rm';
      const args = words.slice(at + 1);
      const recursive = args.some(
        (w) => /^-{1,2}[a-z]*r[a-z]*$/i.test(w) || (dos && /^\/s$/i.test(w)),
      );
      if (recursive && args.some((w) => !(dos && /^\/[a-z]$/i.test(w)) && isRoot(w)))
        return {
          id: 'builtin-rm-root',
          reason: 'Recursive deletion of a drive, system root or home directory is blocked.',
        };
    }
    const git = words.findIndex((w) => /^(?:.*[\\/])?git(?:\.exe)?$/i.test(w));
    const push = git < 0 ? -1 : words.indexOf('push', git + 1);
    if (push < 0) continue;
    const args = words.slice(push + 1);
    if (
      args.some((w) => /^(?:--force.*|-[a-z]*f[a-z]*|\+.+)$/i.test(w)) &&
      args.some((w) => /(?:^|[+:/])(?:main|master)$/i.test(w))
    )
      return {
        id: 'builtin-force-push-protected',
        reason: 'Force pushing to main or master is blocked.',
      };
  }
  return undefined;
}
export function decidePermission(
  req: Request,
  mode: PolicyMode,
  network: NetworkMode,
  root: string,
  // The combined decision of the person's and the project's rules.
  rule: Rule | undefined,
  remembered: boolean,
): Rule {
  if (
    rule === 'deny' ||
    (req.command && commandGuard(req.command)) ||
    (mode === 'read_only' && !['file_read', 'network', 'question'].includes(req.kind)) ||
    (req.kind === 'network' && network === 'off')
  )
    return 'deny';
  if (req.kind === 'question') return 'ask';
  // The provider runs the search itself. Nothing on this computer opens a connection.
  if (req.kind === 'network' && req.tool === 'WebSearch') return 'allow';
  for (const path of req.paths ?? []) {
    const full = resolve(root, path);
    if (secretPath.test(full)) return 'deny';
    const rel = relative(root, full);
    if (
      isAbsolute(rel) ||
      rel.startsWith('..') ||
      /(?:^|[\\/])(?:\.git|\.env[^\\/]*)(?:[\\/]|$)/i.test(rel)
    )
      return 'ask';
  }
  if (rule) return rule;
  if (req.command && /[&|;$<>\r\n]/.test(req.command)) return 'ask';
  return remembered ? 'allow' : 'ask';
}
export function permissionKey(req: Request) {
  if (req.kind === 'command' && req.command)
    return JSON.stringify([req.kind, req.cwd, req.command]);
  if ((req.kind === 'file_read' || req.kind === 'file_write') && req.paths?.length)
    return JSON.stringify([req.kind, req.paths]);
  // One host for page reads, one tool for everything else.
  if (req.kind === 'network' && req.tool) {
    const host = hostOf(req.input);
    return host ? JSON.stringify([req.kind, req.tool, host]) : undefined;
  }
  if ((req.kind === 'mcp_tool' || req.kind === 'other') && req.tool)
    return JSON.stringify([req.kind, req.tool]);
  return undefined;
}
