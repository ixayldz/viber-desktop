import type { AgentQuestion } from '@viber-desktop/contracts';
import { list, type Obj, obj, str } from './native.js';

type Field = { key: string; other?: string; type: string; question: AgentQuestion; values: Obj };

function choices(p: Obj): Obj[] {
  const items = obj(p.items);
  const titled = [p.oneOf, items.anyOf, items.oneOf].map(list).find((x) => x.length);
  if (titled) return titled.map(obj);
  const names = list(p.enumNames);
  const plain = [p.enum, items.enum].map(list).find((x) => x.length) ?? [];
  if (plain.length) return plain.map((value, i) => ({ const: value, title: names[i] ?? value }));
  if (p.type !== 'boolean') return [];
  return [
    { const: true, title: 'Evet' },
    { const: false, title: 'Hayır' },
  ];
}
// Agents and MCP servers ask the person with a small JSON Schema ("elicitation"). This turns the
// form into question cards, and the answers back into the content the form expects.
export function readForm(schema: unknown) {
  const properties = obj(obj(schema).properties);
  const required = list(obj(schema).required);
  const fields: Field[] = [];
  for (const [key, value] of Object.entries(properties)) {
    // Antigravity adds a free text field next to every choice. The card has one of its own.
    if (key.endsWith('_other') && properties[key.slice(0, -6)]) continue;
    const p = obj(value);
    const options = choices(p).map((o) => ({
      label: String(o.title ?? o.const),
      description: str(o.description),
    }));
    let question = str(p.title) || str(p.description) || key;
    if (fields.some((f) => f.question.question === question)) question = `${question} (${key})`;
    fields.push({
      key,
      ...(properties[`${key}_other`] ? { other: `${key}_other` } : {}),
      type: str(p.type),
      values: Object.fromEntries(choices(p).map((o) => [String(o.title ?? o.const), o.const])),
      question: {
        question,
        header: p.title ? str(p.description) : '',
        multiSelect: p.type === 'array',
        optional: !properties[`${key}_other`] && !required.includes(key),
        options,
      },
    });
  }
  return {
    questions: fields.map((f) => f.question),
    content(answers: Record<string, string> = {}): Obj {
      const content: Obj = {};
      for (const { key, other, type, question, values } of fields) {
        let rest = answers[question.question]?.trim() ?? '';
        if (!rest) continue;
        const labels = Object.keys(values).sort((a, b) => b.length - a.length);
        if (!labels.length) {
          content[key] = type === 'number' || type === 'integer' ? Number(rest) : rest;
          continue;
        }
        const picked: unknown[] = [];
        for (;;) {
          const label = labels.find((x) => rest === x || rest.startsWith(`${x}, `));
          if (!label) break;
          picked.push(values[label]);
          rest = rest.slice(label.length + 2);
          if (!question.multiSelect) break;
        }
        if (picked.length) content[key] = question.multiSelect ? picked : picked[0];
        if (rest && other) content[other] = rest;
      }
      return content;
    },
  };
}
