import { type Item, proofResult, ViberError } from '@viber-desktop/contracts';

function decided(outcome: NonNullable<Extract<Item, { type: 'approval' }>['outcome']>) {
  if (outcome.answers)
    return Object.entries(outcome.answers)
      .map(([question, answer]) => `Assistant asked: ${question}\nUser: ${answer}`)
      .join('\n');
  if (outcome.decision !== 'deny') return '';
  return `[The user refused: ${outcome.summary}${outcome.feedback ? `. Reason: ${outcome.feedback}` : ''}]`;
}

function render(item: Item) {
  switch (item.type) {
    case 'user_message':
      return (
        'User: ' +
        item.text +
        (item.files?.length
          ? ' [Attached in .viber-desktop-artifacts/files: ' + item.files.join(', ') + ']'
          : '')
      );
    case 'agent_message':
      return 'Assistant: ' + item.text;
    case 'file_change':
      return '[Changed files: ' + item.changes.map((c) => c.path).join(', ') + ']';
    case 'command':
      return (
        '[Ran: ' + item.command.slice(0, 300) + ' (exit code ' + (item.exitCode ?? 'unknown') + ')]'
      );
    case 'approval':
      return item.outcome ? decided(item.outcome) : '';
    case 'artifact':
      return '[Artifact: ' + item.artifactId + ']';
    case 'proof':
      return [
        ...item.checks.map((c) => '[Check ' + proofResult(c) + ': ' + c.text + ']'),
        ...item.open.map((o) => '[Open: ' + o.text + ']'),
        ...(item.values ?? [])
          .filter((v) => v.before !== v.after)
          .map(
            (v) =>
              '[Result of ' +
              v.text +
              ': old ' +
              JSON.stringify(v.before) +
              ', new ' +
              JSON.stringify(v.after) +
              '. The person ' +
              (v.right ? 'wants ' + JSON.stringify(v.right) : 'has not decided') +
              ']',
          ),
        ...(item.teardown?.unnoticed ?? []).map(
          (u) => '[No check notices when this is removed: ' + u.path + ':' + u.line + ']',
        ),
      ].join('\n');
    case 'plan':
      return '[Plan: ' + JSON.stringify(item.steps) + ']';
    default:
      return '';
  }
}

function redact(text: string) {
  return text
    .replace(/(authorization\s*:\s*(?:bearer|basic)\s+)\S+/gi, '$1[redacted]')
    .replace(
      /(\b(?:api[_-]?key|password|token|secret|[\w]+_(?:api_key|token|secret|password))\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '$1[redacted]',
    );
}

// Reserve critical context before filling the remaining space with recent events. What must not be
// lost may go beyond the usual size, for example a long text that the person pasted.
export function transcript(items: Item[], usual = 48000, most = Math.max(usual, 200000)): string {
  const first = items.findIndex((i) => i.type === 'user_message');
  const last = items.findLastIndex((i) => i.type === 'user_message');
  const proof = items.findLastIndex((i) => i.type === 'proof');
  const lines = items.map((i) => redact(render(i)));
  const pinned = items.map(
    (i, n) => n === first || n === last || n === proof || i.type === 'approval',
  );
  const needed = lines.filter((line, n) => pinned[n] && line).join('\n').length;
  if (needed > most)
    throw new ViberError(
      'INVALID_STATE',
      'Critical handoff context exceeds the limit. Review the conversation before continuing.',
    );
  const limit = Math.max(usual, needed);
  const selected = new Set<number>();
  let size = 0;
  function add(n: number) {
    const line = lines[n];
    if (!line) return true;
    const next = size + line.length + (selected.size ? 1 : 0);
    if (next > limit) return false;
    size = next;
    selected.add(n);
    return true;
  }
  for (const [n, critical] of pinned.entries()) {
    if (critical) add(n);
  }
  let omitted = false;
  for (let n = items.length - 1; n >= 0; n--) if (!pinned[n] && !add(n)) omitted = true;
  const result = lines.filter((_, n) => selected.has(n)).join('\n');
  const marker = '[Some history omitted]\n';
  return omitted && result.length + marker.length <= limit ? marker + result : result;
}
