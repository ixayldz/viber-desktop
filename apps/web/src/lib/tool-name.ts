import type { TFunction } from 'i18next';

// Viber Desktop's own tools read as plain words. Other servers keep the names they gave.
const own: Record<string, 'browser' | 'runner' | 'proof'> = {
  viber_desktop_browser: 'browser',
  viber_desktop_app: 'runner',
  viber_desktop_proof: 'proof',
};
const text = (value: unknown) => (typeof value === 'string' ? value : '');

export function toolLabel(t: TFunction, server: string, tool: string, input: unknown) {
  const kind = own[server];
  if (!kind) return { label: `${server} · ${tool}`, detail: '', kind };
  const name = tool.replace(/^browser_/, '');
  const args = (input ?? {}) as Record<string, unknown>;
  const detail = (
    kind === 'proof'
      ? [args.text, args.why]
      : [args.command, args.url, args.element, args.text, args.key]
  )
    .map(text)
    .find(Boolean);
  return {
    label: `${t(`${kind}.title`)} · ${t(`${kind}.${kind === 'proof' ? 'tools.' : ''}${name}`, { defaultValue: name })}`,
    detail: (detail ?? '').slice(0, 120),
    kind,
  };
}
export function approvalTool(tool: string | undefined) {
  const [, server = '', name = ''] = /^mcp__(.+?)__(.+)$/.exec(tool ?? '') ?? [];
  return own[server] ? { server, name } : undefined;
}
