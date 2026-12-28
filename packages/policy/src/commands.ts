import { isAbsolute, relative, resolve } from 'node:path';

export interface Part {
  text: string;
  words: string[];
}
const quiet =
  /\s*(?:\b[12]|(?<=\s))?>\s*(?:\/dev\/null|\$null)(?=[\s|;&]|$)|\s*\b2>&1(?=[\s|;&]|$)/gi;

// Splits a command line into simple commands. Undefined means that something in it is not
// understood, so a person has to look at it. The same text may run in Bash, PowerShell or cmd,
// and only what all three read in the same way is accepted.
export function commandParts(command: string): Part[] | undefined {
  const line = command.replace(quiet, ' ').trim();
  const parts: Part[] = [];
  let text = '',
    word = '',
    words: string[] = [];
  const endWord = () => {
    if (word) words.push(word);
    word = '';
  };
  const endPart = () => {
    endWord();
    if (!words.length) return false;
    parts.push({ text: text.trim().replace(/\s+/g, ' '), words });
    text = '';
    words = [];
    return true;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i] as string;
    if (c === '"' || c === "'") {
      const end = line.indexOf(c, i + 1);
      const inner = line.slice(i + 1, end);
      if (end < 0 || line[end + 1] === c || inner.endsWith('\\')) return undefined;
      // cmd does not know single quotes, so nothing special may hide in them.
      if ((c === '"' ? /[$`%\r\n"]/ : /[$`%&|;<>(){}\r\n"]/).test(inner)) return undefined;
      text += line.slice(i, end + 1);
      word += inner || ' ';
      i = end;
    } else if (c === ';' || c === '|' || (c === '&' && line[i + 1] === '&')) {
      if (!endPart()) return undefined;
      if (c !== ';' && line[i + 1] === c) i++;
    } else if (/[&<>(){}$`%\r\n]/.test(c)) return undefined;
    else {
      text += c;
      if (/\s/.test(c)) endWord();
      else word += c;
    }
  }
  return endPart() ? parts : undefined;
}

function insidePath(word: string, cwd: string, root: string) {
  if (word.startsWith('~') || /(?:^|[\\/])\.env/i.test(word)) return false;
  const path = process.platform === 'win32' ? word.replace(/^\/([a-z])(?=\/|$)/i, '$1:/') : word;
  const rel = relative(root, resolve(cwd, path));
  return !isAbsolute(rel) && rel !== '..' && !/^\.\.[\\/]/.test(rel);
}
const readers =
  /^(?:ls|cat|head|tail|wc|grep|rg|find|cut|diff|cmp|nl|stat|file|basename|dirname|sort|dir|type|gc|gci|gi|sls|select|measure|ft|fl|Get-(?:ChildItem|Content|Item|Command)|Select-(?:String|Object)|Sort-Object|Measure-Object|Test-Path|Resolve-Path|Format-(?:Table|List)|Out-String)$/i;
const plain = /^(?:pwd|which|where|echo|true|gl|Get-Location|Write-(?:Output|Host))$/i;
const versioned =
  /^(?:node|npm|pnpm|yarn|bun|deno|git|python3?|py|uv|dotnet|cargo|rustc|go|java|gh)$/;
// Options that run a program or write a file.
const unsafe =
  /^(?:-(?:delete|exec|execdir|ok|okdir|fprint\w*|fls)|--(?:pre|pre-glob|hostname-bin|output|ext-diff|textconv|compress-program|open-files-in-pager)(?:=.*)?|-O.*)$/i;
const simpleOption = /^-{1,2}[\w-]*(?:=[\w.,:-]*)?$/;

export function isReadOnly({ words }: Part, cwd: string, root: string) {
  const [name = '', ...args] = words;
  const paths = (list: string[]) =>
    list.every((w) =>
      w.startsWith('-') ? simpleOption.test(w) && !unsafe.test(w) : insidePath(w, cwd, root),
    );
  if (plain.test(name)) return true;
  if (versioned.test(name) && args.length === 1 && /^(?:--version|-v|-V)$/.test(args[0] ?? ''))
    return true;
  // sed can write files and run programs. Printing a range of lines is the one safe use.
  if (name === 'sed')
    return args[0] === '-n' && /^\d+(?:,\d+)?p$/.test(args[1] ?? '') && paths(args.slice(2));
  if (name === 'uniq') return args.every((w) => /^-[cdiu]+$/.test(w));
  if (/^sort$/i.test(name) && args.some((w) => /^-\w*o/.test(w))) return false;
  if (name === 'git') {
    const [sub = '', ...rest] = args;
    if (sub === 'branch')
      return rest.every((w) => /^(?:-a|-r|-v|-vv|--all|--list|--show-current)$/.test(w));
    if (sub === 'remote') return rest.every((w) => w === '-v');
    if (sub === 'stash') return rest.length === 1 && rest[0] === 'list';
    return (
      /^(?:status|diff|log|show|rev-parse|ls-files|blame|shortlog|describe)$/.test(sub) &&
      paths(rest)
    );
  }
  // PowerShell also reads the environment and the registry as drives, like env:NAME.
  return readers.test(name) && paths(args) && !args.some((w) => /^[^\\/]{2,}:/.test(w));
}
// Small file work inside the task. Allowed where edits are, because an edit could do the same.
export function isFileWork({ words }: Part, cwd: string, root: string) {
  const [name = '', ...args] = words;
  const options = args.filter((w) => w.startsWith('-'));
  const paths = args.filter((w) => !w.startsWith('-'));
  return (
    /^(?:mkdir|touch|cp|mv|rm|rmdir)$/.test(name) &&
    paths.length > 0 &&
    options.every((w) => (name === 'rm' ? w === '-f' : /^-[prvfna]+$/.test(w))) &&
    paths.every(
      (w) =>
        !/[*?[\]]|^[^\\/]{2,}:|(?:^|[\\/])\.(?:git|viber-desktop|claude|codex|agents|gemini|mcp)/i.test(
          w,
        ) &&
        insidePath(w, cwd, root) &&
        resolve(cwd, w) !== resolve(root),
    )
  );
}
// The directory after a `cd`, or undefined when it leaves the task.
export function changedDirectory({ words }: Part, cwd: string, root: string) {
  const [name = '', target = '', ...more] = words;
  if (!/^(?:cd|chdir|Set-Location|sl)$/i.test(name) || !target || more.length) return undefined;
  if (target.startsWith('-') || !insidePath(target, cwd, root)) return undefined;
  const path =
    process.platform === 'win32' ? target.replace(/^\/([a-z])(?=\/|$)/i, '$1:/') : target;
  return resolve(cwd, path);
}

const checkers =
  /^(?:vitest|jest|mocha|tsc|eslint|prettier|biome|playwright|pytest|ruff|mypy|phpunit|rspec)$/;
// How many leading words name one job, so that its other arguments may vary.
function jobLength(words: string[]) {
  const [a = '', b = '', c = ''] = words;
  if (/^(?:pnpm|npm|yarn|bun)$/.test(a)) {
    if (/^run(?:-script)?$/.test(b)) return /^[\w:.-]+$/.test(c) && !c.startsWith('-') ? 3 : 0;
    if (/^(?:test|t|lint|build|check|typecheck|format|e2e)(?::[\w:.-]+)?$/.test(b)) return 2;
    if (b === 'exec') return checkers.test(c) ? 3 : 0;
    return checkers.test(b) ? 2 : 0;
  }
  if (/^(?:npx|bunx)$/.test(a)) return checkers.test(b) ? 2 : 0;
  if (a === 'git') return /^(?:add|commit)$/.test(b) ? 2 : 0;
  if (a === 'cargo') return /^(?:test|build|check|clippy|fmt)$/.test(b) ? 2 : 0;
  if (a === 'go') return /^(?:test|build|vet|fmt)$/.test(b) ? 2 : 0;
  if (a === 'dotnet') return /^(?:build|test|restore|format)$/.test(b) ? 2 : 0;
  if (/^(?:python3?|py)$/.test(a)) return b === '-m' && checkers.test(c) ? 3 : 0;
  return checkers.test(a) ? 1 : 0;
}
const scripts =
  /^(?:test|t|lint|build|check|typecheck|type-check|format|e2e|coverage|verify|validate)(?:[:.-][\w:.-]+)?$/;
// Checks, builds and local commits, which every project runs many times a day.
export function isKnownJob({ words }: Part) {
  const [name = '', verb = '', script = ''] = words;
  if (!jobLength(words)) return false;
  return /^run(?:-script)?$/.test(verb) && /^(?:pnpm|npm|yarn|bun)$/.test(name)
    ? scripts.test(script)
    : true;
}
// The rule that "always allow" would save for one simple command.
export function commandPattern({ words, text }: Part) {
  const length = jobLength(words);
  return length ? `glob:${words.slice(0, length).join(' ')} *` : `exact:${text}`;
}
