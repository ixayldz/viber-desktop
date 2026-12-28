import type { Item, Thread } from '@viber-desktop/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { confirmTrust } from '../lib/trust';
import { rpcClient, useAppStore } from '../store/app-store';
export function ThreadTransfer({ thread, items }: { thread: Thread; items: Item[] }) {
  const { t } = useTranslation();
  const providers = useAppStore((s) => s.providers).filter(
    (p) =>
      p.installed &&
      (p.provider === 'mock') === (thread.provider === 'mock') &&
      p.authenticated !== false &&
      !(p.provider === 'acp' && thread.policy === 'read_only'),
  );
  const last = [...items]
    .reverse()
    .find((i) => i.type === 'agent_message' && i.status === 'completed');
  const [summary, setSummary] = useState(
    (last?.type === 'agent_message' ? last.text : thread.title).slice(0, 8000),
  );
  const [provider, setProvider] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function transfer() {
    if (busy || !provider || !summary.trim()) return;
    setBusy(true);
    setError('');
    try {
      if (provider !== 'mock' && !(await confirmTrust(thread.projectId, t('composer.trust'))))
        return;
      const next = await rpcClient.call<Thread>('thread.handoff', {
        threadId: thread.id,
        toProvider: provider,
        summary,
      });
      await useAppStore.getState().selectThread(next.id);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mt-4 space-y-2 border-t border-zinc-800 pt-4">
      <h3 className="font-semibold">{t('memory.transfer')}</h3>
      <p className="text-zinc-400">{t('memory.share')}</p>
      <select
        data-testid="transfer-provider"
        aria-label={t('memory.target')}
        className="w-full rounded bg-zinc-800 p-2"
        value={provider}
        onChange={(e) => setProvider(e.target.value)}
      >
        <option value="">{t('memory.target')}</option>
        {providers.map((p) => (
          <option key={p.provider} value={p.provider}>
            {t('providerNames.' + p.provider)}
          </option>
        ))}
      </select>
      <textarea
        aria-label={t('memory.summary')}
        className="w-full rounded bg-zinc-900 p-2"
        rows={6}
        maxLength={8000}
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
      />
      <button
        type="button"
        data-testid="transfer-start"
        disabled={busy || !provider || !summary.trim()}
        className="rounded bg-blue-600 px-3 py-2 disabled:opacity-40"
        onClick={() => void transfer()}
      >
        {t('memory.send')}
      </button>
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}
