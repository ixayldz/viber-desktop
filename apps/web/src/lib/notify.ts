import type { DomainEvent, Thread } from '@viber-desktop/contracts';
import i18next from 'i18next';
import { desktop } from './desktop';

// Browsers only show the permission question after a click, so this runs when a task is sent.
export function allowNotifications() {
  if ('Notification' in globalThis && Notification.permission === 'default')
    void Notification.requestPermission();
}
// Tells the person that a task needs them or is done while they look at something else.
export function notify(event: DomainEvent, threads: () => Thread[], open: (id: string) => void) {
  if (document.hasFocus()) return;
  const waiting = event.type === 'approval.requested';
  const ended =
    event.type === 'thread.statusChanged' && ['idle', 'error'].includes(event.payload.status);
  if (!waiting && !ended) return;
  const find = () => threads().find((t) => t.id === event.payload.threadId);
  const thread = find();
  const tested =
    ended && thread?.origin === 'proof' && threads().find((t) => t.id === thread.parentId);
  if (tested) return tell(tested, event.payload.status, open, i18next.t('proof.ready'));
  // A finished worker reports to its lead, not to the person.
  if (!thread || (ended && (thread.role || thread.runId))) return;
  // A scheduled task that found nothing to do is archived a moment later. Stay quiet about it.
  if (ended && thread.origin === 'automation')
    setTimeout(() => !find()?.archivedAt && tell(thread, event.payload.status, open), 3000);
  else if (waiting) tell(thread, 'awaiting_approval', open, event.payload.summary);
  else tell(thread, event.payload.status, open);
}
function tell(
  thread: Thread,
  status: Thread['status'],
  open: (id: string) => void,
  body = i18next.t(`status.${status}`),
) {
  void desktop?.attention().catch(() => {});
  if (!('Notification' in globalThis) || Notification.permission !== 'granted') return;
  const note = new Notification(thread.title, { body, tag: thread.id });
  note.onclick = () => {
    void desktop?.show().catch(() => {});
    window.focus();
    open(thread.id);
  };
}
