import type { MemorySuggestion } from '@viber-desktop/contracts';
import type { RpcRouterDeps } from './rpc-router.js';
export function suggestions(storage: RpcRouterDeps['storage'], projectId: string) {
  const known = new Set<string>(),
    pending = new Map<string, MemorySuggestion>();
  for (const e of storage.readEvents({ streams: [projectId] })) {
    if (e.type === 'memory.proposalResolved') {
      known.add(e.payload.id);
      pending.delete(e.payload.id);
    }
    if (e.type === 'memory.proposal') {
      const { threadId, source } = e.payload;
      for (const proposal of e.payload.proposals) {
        if (!known.has(proposal.id)) pending.set(proposal.id, { ...proposal, threadId, source });
        known.add(proposal.id);
      }
    }
  }
  return { known, pending };
}
