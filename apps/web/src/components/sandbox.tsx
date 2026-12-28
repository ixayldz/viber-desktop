import type { SandboxStatus } from '@viber-desktop/contracts';
import { ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { messageOf } from '../lib/error-text';
import { rpcClient } from '../store/app-store';

// Shows whether automatic mode can run commands in a sandbox on this computer.
export function Sandbox() {
  const { t } = useTranslation();
  const [state, setState] = useState<SandboxStatus['state']>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    rpcClient
      .call<SandboxStatus>('sandbox.status')
      .then((s) => active && setState(s.state))
      .catch((e) => active && setError(messageOf(e)));
    return () => {
      active = false;
    };
  }, []);
  async function setUp() {
    setBusy(true);
    setError('');
    try {
      setState((await rpcClient.call<SandboxStatus>('sandbox.setup')).state);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  if (!state && !error) return null;
  return (
    <section className="sandbox-status" data-state={state} data-testid="sandbox-status">
      <ShieldCheck />
      <div>
        <strong>{t('sandbox.title')}</strong>
        {state && <p>{t('sandbox.' + state)}</p>}
        {error && (
          <p role="alert" className="text-red-300">
            {error}
          </p>
        )}
      </div>
      {state === 'setup' && (
        <button type="button" className="primary" disabled={busy} onClick={() => void setUp()}>
          {t(busy ? 'sandbox.working' : 'sandbox.setUp')}
        </button>
      )}
    </section>
  );
}
