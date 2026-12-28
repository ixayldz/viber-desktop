import type { Item } from '@viber-desktop/contracts';

function decided(outcome: NonNullable<Extract<Item, { type: 'approval' }>['outcome']>) {
  if (outcome.answers)
    return Object.entries(outcome.answers)
      .map(([question, answer]) => `Assistant asked: ${question}\nUser: ${answer}`)
      .join('\n');
  if (outcome.decision !== 'deny') return '';
  return `[The user refused: ${outcome.summary}${outcome.feedback ? `. Reason: ${outcome.feedback}` : ''}]`;
}

// What another model needs to carry on a conversation. The newest part wins when it gets long.
export function transcript(items: Item[], limit = 48000): string {
  const lines: string[] = [];
  let size = 0;
  for (const item of items.toReversed()) {
    const line =
      item.type === 'user_message'
        ? `User: ${item.text}${item.files?.length ? ` [Attached in .viber-desktop-artifacts/files: ${item.files.join(', ')}]` : ''}`
        : item.type === 'agent_message'
          ? `Assistant: ${item.text}`
          : item.type === 'file_change'
            ? `[Changed files: ${item.changes.map((c) => c.path).join(', ')}]`
            : item.type === 'command'
              ? `[Ran: ${item.command.slice(0, 300)} (exit code ${item.exitCode ?? 'unknown'})]`
              : item.type === 'approval' && item.outcome
                ? decided(item.outcome)
                : '';
    if (!line) continue;
    size += line.length + 1;
    if (size > limit) {
      lines.push('[Earlier messages were left out]');
      break;
    }
    lines.push(line);
  }
  return lines.toReversed().join('\n');
}
