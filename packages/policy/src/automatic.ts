import { relative, resolve } from 'node:path';
import type { AskReason } from '@viber-desktop/contracts';
import {
  changedDirectory,
  commandParts,
  isFileWork,
  isKnownJob,
  isReadOnly,
  type Part,
} from './commands.js';
import type { Request } from './index.js';

// What automatic mode may do with a command that no rule decides.
export interface Plan {
  // Something a person has to look at, wherever the command runs.
  risk?: AskReason;
  // The limits of a sandbox do not get in its way.
  sandbox: boolean;
  // An everyday job of the project that may also run without a sandbox.
  outside: boolean;
  programs: string[];
}
const managers = /^(?:npm|pnpm|yarn|bun)$/;
const removers = /^(?:rm|rmdir|rd|del|erase|remove-item|ri|unlink|shred|rimraf)$/;
const services =
  /^(?:gh|glab|vercel|netlify|firebase|fly|flyctl|wrangler|aws|az|gcloud|kubectl|helm|terraform|heroku|twine)$/;
const clients =
  /^(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|ssh|scp|sftp|ftp|rsync|telnet|nc|ncat|uvx|pipx|brew|choco|winget|scoop|apt|apt-get|composer)$/;
const system =
  /^(?:sudo|su|runas|shutdown|reboot|reg|regedit|schtasks|sc|net|netsh|icacls|takeown|chown|setx|kill|taskkill|pkill|killall|stop-process|start-process|format|diskpart|mkfs|dd|crontab|systemctl|wsl|docker|podman)$/;
const publishing = /^(?:publish|deploy|release|ship)(?:[:.-].*)?$/;
// Programs and words that start the program after them.
const wrappers =
  /^(?:env|xargs|time|nohup|exec|command|builtin|then|do|else|if|while|until|!|npx|bunx|cmd|bash|sh|zsh|powershell|pwsh|cross-env|start|call)$/;

function riskOf(words: string[]): AskReason | undefined {
  const at = words.findIndex((w) => !/^(?:[\w]+=.*|-.*|\/[a-z])$/.test(w) && !wrappers.test(w));
  const program = words[at];
  if (!program) return undefined;
  // The verb of `git -C dir push` or `pnpm --filter web add` may stand after options.
  const rest = words.slice(at + 1);
  const has = (pattern: RegExp) => rest.some((w) => pattern.test(w));
  if (removers.test(program)) return 'delete';
  if (services.test(program)) return 'publish';
  if (clients.test(program)) return 'network';
  if (system.test(program)) return 'system';
  if (program === 'git') {
    if (has(/^push$/)) return 'publish';
    if (has(/^(?:clean|reset|restore|checkout|switch|rebase|filter-branch|gc|prune|worktree)$/))
      return 'delete';
    if (has(/^(?:branch|stash|tag)$/) && has(/^(?:-d|--delete|drop|clear|pop)$/)) return 'delete';
    if (has(/^(?:clone|fetch|pull|remote|submodule)$/)) return 'network';
    if (has(/^config$/)) return 'system';
  }
  if (program === 'find') {
    if (has(/^-delete$/)) return 'delete';
    const next = rest.findIndex((w) => /^-(?:exec|execdir|ok|okdir)$/.test(w));
    if (next >= 0) return riskOf(rest.slice(next + 1));
  }
  if (managers.test(program)) {
    if (has(publishing)) return 'publish';
    if (!rest.length && program === 'yarn') return 'network';
    if (has(/^(?:install|i|ci|add|update|up|upgrade|dlx|create|init|x|remove|link|login)$/))
      return 'network';
    const next = rest.indexOf('exec');
    if (next >= 0) return riskOf(rest.slice(next + 1));
  }
  if (/^(?:pip3?|uv|poetry|cargo|go|dotnet|gem|bundle|conda)$/.test(program)) {
    if (has(/^publish$/)) return 'publish';
    if (has(/^(?:install|add|sync|update|get|mod|restore|tool|nuget|fetch|download)$/))
      return 'network';
  }
  if (/^python3?$|^py$/.test(program) && has(/^pip$/)) return 'network';
  return undefined;
}
// Quotes split as well, so that `bash -c "git push"` is not a way around.
const segments = (text: string) =>
  text
    .toLowerCase()
    .split(/["'`;|&()<>{}\r\n]+/)
    .map((segment) =>
      segment
        .split(/\s+/)
        .map((w) => w.replace(/^.*[\\/](?=[\w.-]+$)/, '').replace(/\.(?:exe|cmd|bat|ps1)$/, ''))
        .filter(Boolean),
    );
// npx runs what is installed, and downloads everything else.
const downloads = ({ words }: Part) => /^(?:npx|bunx)$/.test(words[0] ?? '');
const writesGit = ({ words }: Part) => words[0] === 'git';
const apps = /^(?:dev|start|serve|preview)(?::[\w:.-]+)?$/;
const startsApp = ({ words }: Part) =>
  managers.test(words[0] ?? '') &&
  apps.test((words[1] === 'run' ? words[2] : words[1]) ?? '') &&
  words.length <= (words[1] === 'run' ? 3 : 2);

export function planCommand(req: Request, root: string, isApp = false): Plan {
  const command = req.command?.trim() ?? '';
  let cwd = resolve(root, req.cwd ?? root);
  const none = { sandbox: false, outside: false, programs: [] };
  if (!command || relative(root, cwd).startsWith('..')) return none;
  const parts = commandParts(command);
  const open: Part[] = [];
  for (const part of parts ?? []) {
    const next = changedDirectory(part, cwd, root);
    if (next !== undefined) cwd = next;
    else if (!isReadOnly(part, cwd, root) && !isFileWork(part, cwd, root)) open.push(part);
  }
  const texts = parts ? open.map((part) => part.text) : [command];
  for (const text of texts) {
    // A path keeps its folders here: `src/.env/x` and `.env.local` both count.
    if (/(?:^|[\s"'=\\/])\.env(?:$|[\s"'.\\/])/i.test(text)) return { ...none, risk: 'secrets' };
    for (const words of [...segments(text), ...segments(text.replace(/["']/g, ''))]) {
      const risk = riskOf(words);
      if (risk) return { ...none, risk };
    }
  }
  if (open.some((part) => downloads(part) && !isKnownJob(part)))
    return { ...none, risk: 'network' };
  return {
    // The history of the repository is outside the folder of the task.
    sandbox: parts ? !open.some(writesGit) : !/\bgit\b/.test(command),
    outside: Boolean(parts) && open.every((part) => isKnownJob(part) || (isApp && startsApp(part))),
    programs: [...new Set(open.map((part) => part.words[0] ?? ''))],
  };
}
// Written by the model in front of a command that the sandbox got in the way of.
const MARK = /^VIBER_DESKTOP_NO_SANDBOX=1\s+/;
export function withoutMark(req: Request): { request: Request; marked: boolean } {
  if (!req.command || !MARK.test(req.command)) return { request: req, marked: false };
  const command = req.command.replace(MARK, '');
  const summary = req.summary === req.command ? command : req.summary;
  return { request: { ...req, command, summary }, marked: true };
}
