import { ChevronRight, MessageSquarePlus, Undo2 } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type CodeLine, useHighlight } from '../lib/highlight';
import { type PatchFile, parsePatch } from '../lib/patch';
import { Line } from './code';

interface Actions {
  revert?: (path: string, hunk?: number) => void;
  comment?: (path: string, line: number, body: string) => Promise<void>;
  busy: boolean;
}
type Hunk = PatchFile['hunks'][number];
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
  const [at, setAt] = useState('');
  const [body, setBody] = useState('');
  const { revert, comment, busy } = act;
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
                  const id = `${h}:${n}`;
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: lines never move inside one diff.
                    <div key={n}>
                      <div className={`line ${line.kind}`}>
                        {comment ? (
                          <button
                            type="button"
                            title={t('desk.comment')}
                            aria-label={`${t('desk.comment')} ${file.path}:${line.line}`}
                            onClick={() => setAt(at === id ? '' : id)}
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
                      {at === id && comment && (
                        <form
                          className="line-note"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!body.trim()) return;
                            void comment(file.path, line.line, body.trim()).then(() => {
                              setAt('');
                              setBody('');
                            });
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
