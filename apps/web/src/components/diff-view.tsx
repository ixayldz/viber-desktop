import type { Comment } from '@viber-desktop/contracts';
import { ChevronRight, MessageSquarePlus, Undo2, X } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type CodeLine, useHighlight } from '../lib/highlight';
import { type PatchFile, parsePatch } from '../lib/patch';
import { Line } from './code';

export interface LineNote {
  path: string;
  startLine: number;
  endLine: number;
  snippet: string;
  body: string;
}
interface Actions {
  revert?: (path: string, hunk?: number) => void;
  comment?: (note: LineNote) => Promise<void>;
  dismiss?: (commentId: string) => void;
  drafts?: Comment[];
  busy: boolean;
}
type Hunk = PatchFile['hunks'][number];
const marks: Record<string, string> = { add: '+', del: '-' };
// The chosen lines the way a diff shows them, so that removed lines are not mistaken for new ones.
export const quoted = (lines: Hunk['lines']) =>
  lines
    .map((l) => `${marks[l.kind] ?? ' '}${l.text}`)
    .join('\n')
    .slice(0, 8000);
function Colours({
  hunk,
  path,
  children,
}: {
  hunk: Hunk;
  path: string;
  children: (lines: CodeLine[]) => ReactNode;
}) {
  return children(useHighlight(hunk.lines.map((line) => line.text).join('\n'), path));
}
function File({ file, open: initial, ...act }: { file: PatchFile; open: boolean } & Actions) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(initial);
  const [at, setAt] = useState<{ hunk: number; from: number; to: number }>();
  const [body, setBody] = useState('');
  const { revert, comment, dismiss, drafts = [], busy } = act;
  const own = drafts.filter((c) => c.path === file.path);
  // A second click with Shift extends the comment over several lines.
  const choose = (hunk: number, line: number, extend: boolean) => {
    if (extend && at?.hunk === hunk)
      setAt({ hunk, from: Math.min(at.from, line), to: Math.max(at.from, line) });
    else setAt(at?.hunk === hunk && at.to === line ? undefined : { hunk, from: line, to: line });
  };
  async function add(hunk: Hunk) {
    if (!at || !comment || !body.trim()) return;
    const lines = hunk.lines.slice(at.from, at.to + 1);
    const numbers = lines.map((l) => l.line);
    await comment({
      path: file.path,
      startLine: Math.min(...numbers),
      endLine: Math.max(...numbers),
      snippet: quoted(lines),
      body: body.trim(),
    });
    setAt(undefined);
    setBody('');
  }
  return (
    <section className="diff-file" data-testid="diff-file">
      <header>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronRight className={open ? 'turned' : ''} />
          <span title={file.path}>{file.path}</span>
          <b>+{file.added}</b>
          <i>−{file.removed}</i>
        </button>
        {revert && file.status !== 'rename' && (
          <button
            type="button"
            disabled={busy}
            aria-label={`${t('desk.revertFile')} ${file.path}`}
            title={t('desk.revertFile')}
            onClick={() => revert(file.path)}
          >
            <Undo2 />
          </button>
        )}
      </header>
      {open && file.binary && <p>{t('diff.binary')}</p>}
      {open &&
        file.hunks.map((hunk, h) => (
          <div key={hunk.header} className="hunk">
            <div className="hunk-head">
              <span>{hunk.header}</span>
              {revert && file.status === 'modify' && (
                <button type="button" disabled={busy} onClick={() => revert(file.path, h)}>
                  {t('desk.revertHunk')}
                </button>
              )}
            </div>
            <Colours hunk={hunk} path={file.path}>
              {(colours) =>
                hunk.lines.map((line, n) => {
                  const chosen = at?.hunk === h && n >= at.from && n <= at.to;
                  const here = own.filter(
                    (c) =>
                      (c.endLine ?? c.startLine) === line.line &&
                      (!c.snippet || c.snippet.split('\n').at(-1) === quoted([line])),
                  );
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: lines never move inside one diff.
                    <div key={n}>
                      <div className={`line ${line.kind}${chosen ? ' chosen' : ''}`}>
                        {comment ? (
                          <button
                            type="button"
                            title={t('diff.commentRange')}
                            aria-label={`${t('desk.comment')} ${file.path}:${line.line}`}
                            onClick={(e) => choose(h, n, e.shiftKey)}
                          >
                            {line.line}
                            <MessageSquarePlus />
                          </button>
                        ) : (
                          <small>{line.line}</small>
                        )}
                        <code>
                          <Line text={line.text || ' '} line={colours[n]} />
                        </code>
                      </div>
                      {here.map((c) => (
                        <div key={c.id} className="line-draft" data-testid="line-draft">
                          <span>{c.body}</span>
                          {dismiss && (
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={t('desk.dismiss')}
                              title={t('desk.dismiss')}
                              onClick={() => dismiss(c.id)}
                            >
                              <X />
                            </button>
                          )}
                        </div>
                      ))}
                      {at?.hunk === h && at.to === n && comment && (
                        <form
                          className="line-note"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void add(hunk);
                          }}
                        >
                          <textarea
                            // biome-ignore lint/a11y/noAutofocus: opened by the click on this line.
                            autoFocus
                            rows={2}
                            value={body}
                            aria-label={t('desk.body')}
                            placeholder={t('diff.commentHint')}
                            onChange={(e) => setBody(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') setAt(undefined);
                              if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
                              e.preventDefault();
                              void add(hunk);
                            }}
                          />
                          <button type="submit" disabled={busy || !body.trim()}>
                            {t('diff.addComment')}
                          </button>
                        </form>
                      )}
                    </div>
                  );
                })
              }
            </Colours>
          </div>
        ))}
    </section>
  );
}
export function DiffView({ patch, ...act }: { patch: string } & Actions) {
  const files = useMemo(() => parsePatch(patch), [patch]);
  const lines = files.reduce((sum, f) => sum + f.added + f.removed, 0);
  return (
    <div className="diff">
      {files.map((file) => (
        <File
          key={file.path}
          file={file}
          open={lines < 800 || (files.length === 1 && lines < 4000)}
          {...act}
        />
      ))}
    </div>
  );
}
