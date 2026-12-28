import type { Request } from './index.js';

// The browser that Viber Desktop gives to every model. The name is reserved for it.
export const BROWSER_SERVER = 'viber_desktop_browser';
const prefix = `mcp__${BROWSER_SERVER}__browser_`;
// These look at the page or arrange the window. They do not act on the site.
const looking =
  /^(?:snapshot|take_screenshot|console_messages|network_requests?|find|wait_for|resize|close|hover|navigate_back)$/;
const field = (input: unknown, name: string) =>
  (input as Record<string, unknown> | undefined)?.[name];

function isLocalPage(input: unknown) {
  const url = URL.parse(String(field(input, 'url')));
  return (
    (url?.protocol === 'http:' || url?.protocol === 'https:') &&
    /^(?:localhost|.+\.localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)
  );
}
// Opening a page of another site is decided like any other network access, by its host.
export function browserRequest(req: Request): Request {
  const url = field(req.input, 'url');
  if (req.tool !== `${prefix}navigate` || typeof url !== 'string' || isLocalPage(req.input))
    return req;
  return { ...req, kind: 'network', summary: url, input: { url } };
}
// Runs any program text in the engine's own process, outside the page.
export const isBrowserCode = (req: Request) => req.tool === `${prefix}run_code_unsafe`;
export function onlyLooks(req: Request) {
  if (req.kind !== 'mcp_tool' || !req.tool?.startsWith(prefix)) return false;
  const name = req.tool.slice(prefix.length);
  if (name === 'navigate') return isLocalPage(req.input);
  if (name === 'tabs') return ['list', 'select'].includes(String(field(req.input, 'action')));
  // A name for the result would write a file into the task.
  return looking.test(name) && field(req.input, 'filename') === undefined;
}
