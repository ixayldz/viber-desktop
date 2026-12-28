// Splits a command line that Codex has quoted the way a POSIX shell reads it.
function words(line: string): string[] | undefined {
  const token = /'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"|\\([\s\S])|([^\s'"\\]+)|(\s+)/y;
  const out: string[] = [];
  let word: string | undefined;
  while (token.lastIndex < line.length) {
    const match = token.exec(line);
    if (!match) return undefined;
    const [, single, double, escaped, plain, space] = match;
    if (space === undefined)
      word =
        (word ?? '') +
        (single ?? double?.replace(/\\([$`"\\\n])/g, '$1') ?? escaped ?? plain ?? '');
    else if (word !== undefined) {
      out.push(word);
      word = undefined;
    }
  }
  if (word !== undefined) out.push(word);
  return out;
}
const shell = /(?:^|[\\/])(?:powershell|pwsh|cmd|bash|zsh|sh)(?:\.exe)?$/i;
const harmless = /^(?:-NoProfile|-NoLogo|-NonInteractive|-l|\/d|\/s)$/i;

// Codex passes every command through a shell and reports that call. People and permission rules
// need the command itself. Anything that is not a plain call of a shell stays as it is.
export function shellScript(command: string): string {
  const [program = '', ...args] = words(command) ?? [];
  const script = args.at(-1);
  const flag = args.at(-2) ?? '';
  return script &&
    shell.test(program) &&
    /^(?:-Command|-c|-lc|\/c)$/i.test(flag) &&
    args.slice(0, -2).every((arg) => harmless.test(arg))
    ? script
    : command;
}
