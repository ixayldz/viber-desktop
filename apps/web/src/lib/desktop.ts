// Native actions of the Windows shell. In a normal browser `desktop` is undefined.
interface Bridge {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}
const bridge = (globalThis as { chrome?: { webview?: Bridge } }).chrome?.webview;
const pending = new Map<
  string,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>();
let next = 0;

bridge?.addEventListener('message', ({ data }) => {
  const reply = data as { id?: string; value?: unknown; error?: string };
  const entry = pending.get(reply.id ?? '');
  if (!entry || !reply.id) return;
  pending.delete(reply.id);
  if (reply.error) entry.reject(new Error(reply.error));
  else entry.resolve(reply.value);
});

function call<T>(type: string, fields: object = {}): Promise<T> {
  const id = String(++next);
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: (value) => resolve(value as T), reject });
    bridge?.postMessage({ id, type, ...fields });
  });
}

export const desktop = bridge && {
  pickFolder: () => call<string | null>('folder'),
  login: (provider: string) => call<'done' | 'install'>('login', { provider }),
  theme: (dark: boolean) => call('theme', { dark }),
  attention: () => call('attention'),
  show: () => call('show'),
};
