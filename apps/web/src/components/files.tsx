import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { rpcClient } from '../store/app-store';
export function Files({
  projectId,
  threadId,
  query,
  insert,
}: {
  projectId: string;
  threadId?: string;
  query: string;
  insert: (file: string) => void;
}) {
  const { t } = useTranslation();
  const [files, setFiles] = useState<string[]>();
  const [file, show] = useState('');
  const [body, setBody] = useState('');
  useEffect(() => {
    let active = true;
    setFiles(undefined);
    show('');
    const timer = setTimeout(
      () =>
        void rpcClient
          .call<string[]>('file.search', { projectId, threadId, query })
          .then((result) => {
            if (active) setFiles(result);
          })
          .catch(() => {
            if (active) setFiles([]);
          }),
      120,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [projectId, threadId, query]);
  useEffect(() => {
    let active = true;
    setBody('');
    if (file)
      void rpcClient
        .call<string>('file.read', { projectId, threadId, path: file })
        .then((result) => {
          if (active) setBody(result);
        })
        .catch((e) => {
          if (active) setBody(messageOf(e));
        });
    return () => {
      active = false;
    };
  }, [projectId, threadId, file]);
  return (
    <div className="file-menu">
      {!files
        ? t('desk.loading')
        : !files.length
          ? t('desk.none')
          : files.map((name) => (
              <div key={name}>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    title={t('desk.insert')}
                    className="truncate"
                    data-choice={name}
                    onClick={() => insert(name)}
                  >
                    {name}
                  </button>
                  <button
                    className="text-blue-300"
                    type="button"
                    onClick={() => show(file === name ? '' : name)}
                  >
                    {t('desk.preview')}
                  </button>
                </div>
                {file === name && <pre>{body}</pre>}
              </div>
            ))}
    </div>
  );
}
