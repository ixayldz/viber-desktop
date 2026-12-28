import type { Thread } from '@viber-desktop/contracts';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { rpcClient } from '../store/app-store';
import { Code } from './code';

export function FileViewer({
  thread,
  path,
  onClose,
}: {
  thread: Thread;
  path: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => ref.current?.showModal(), []);
  useEffect(() => {
    let active = true;
    rpcClient
      .call<string>('file.read', { projectId: thread.projectId, threadId: thread.id, path })
      .then((result) => active && setText(result))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [thread.projectId, thread.id, path]);
  // The message is a poor parent for a window: its styles would apply to the contents.
  return createPortal(
    <dialog ref={ref} className="dialog file-viewer" aria-label={path} onClose={onClose}>
      <header>
        <strong>{path}</strong>
        <button type="button" aria-label={t('desk.close')} onClick={() => ref.current?.close()}>
          <X />
        </button>
      </header>
      {failed ? (
        <p role="alert">{t('timeline.fileUnavailable')}</p>
      ) : (
        <pre>{text === undefined ? '…' : <Code text={text} name={path} />}</pre>
      )}
    </dialog>,
    document.body,
  );
}
