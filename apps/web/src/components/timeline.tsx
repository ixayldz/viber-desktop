import { useVirtualizer } from '@tanstack/react-virtual';
import type { ApprovalRequest, Item } from '@viber-desktop/contracts';
import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ItemCard } from './item-card';

// Team tools show up as worker cards and changed files, so their raw calls only add noise.
// An allowed action already has its own line. Only refusals and answers are worth keeping.
const visible = (item: Item, pending: ApprovalRequest[]) =>
  !(
    item.type === 'approval' &&
    !item.outcome?.answers &&
    item.outcome?.decision !== 'deny' &&
    !pending.some((a) => a.id === item.approvalId)
  ) &&
  !(item.type === 'tool_call' && item.server === 'viber_desktop' && item.status !== 'failed') &&
  !(item.type === 'reasoning' && !item.text.trim()) &&
  !(item.type === 'agent_message' && !item.text && item.status !== 'started');

export function Timeline({
  items: all,
  pendingApprovals,
}: {
  items: Item[];
  pendingApprovals: ApprovalRequest[];
}) {
  const { t } = useTranslation();
  const items = useMemo(
    () => all.filter((item) => visible(item, pendingApprovals)),
    [all, pendingApprovals],
  );
  const parentRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 56,
    // An answered request leaves the list. Heights must follow the item, not its position.
    getItemKey: (index) => items[index]?.id ?? index,
    overscan: 8,
  });

  useEffect(() => {
    if (atBottomRef.current && items.length > 0) {
      virtualizer.scrollToIndex(items.length - 1, { align: 'end' });
    }
  }, [items, virtualizer]);

  const handleScroll = () => {
    const el = parentRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    atBottomRef.current = distance < 48;
  };

  if (items.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">
        {t('timeline.empty')}
      </div>
    );
  }

  return (
    <div ref={parentRef} onScroll={handleScroll} className="talk" data-testid="timeline-scroll">
      <div
        style={{
          height: `${virtualizer.getTotalSize()}px`,
          width: '100%',
          position: 'relative',
        }}
      >
        {virtualizer.getVirtualItems().map((vRow) => {
          const item = items[vRow.index];
          if (!item) return null;
          return (
            <div
              key={item.id}
              data-index={vRow.index}
              ref={virtualizer.measureElement}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${vRow.start}px)`,
              }}
              className="talk-row"
            >
              <div>
                <ItemCard item={item} pendingApprovals={pendingApprovals} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
