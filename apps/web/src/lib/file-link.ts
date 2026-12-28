export const isFileUrl = (url: string) => /^(file:|[a-z]:[\\/])/i.test(url);

// The project file a link points to. Undefined for web links, empty for files outside the task.
export function filePath(href: string, root: string): string | undefined {
  if (!isFileUrl(href) && (/^[a-z][a-z0-9+.-]*:/i.test(href) || /^(#|\/\/|\?)/.test(href))) return;
  let path = href.replace(/^file:\/*/i, '').replace(/[#?].*$/, '');
  try {
    path = decodeURIComponent(path);
  } catch {}
  path = path.replaceAll('\\', '/').replace(/:\d+(?::\d+)?$/, '');
  const base = root.replaceAll('\\', '/').replace(/\/$/, '');
  const absolute = isFileUrl(href) || path.startsWith('/');
  if (!absolute) return path.replace(/^\.\//, '');
  // The slash in front is part of a path on other systems, and dropped from file:///home/me.
  const full = /^[a-z]:/i.test(path) ? path : '/' + path.replace(/^\/+/, '');
  if (!full.toLowerCase().startsWith(base.toLowerCase() + '/')) return '';
  return full.slice(base.length + 1);
}
