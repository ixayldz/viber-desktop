import type { TrustStatus } from '@viber-desktop/contracts';
import i18next from 'i18next';
import { rpcClient } from '../store/app-store';
import { patternText } from './permission';

// Demo tasks never reach a real provider. They only need approval for setup commands.
export async function confirmTrust(projectId: string, prompt: string, demo = false) {
  const info = await rpcClient.call<TrustStatus>('project.trustStatus', { projectId });
  const { commands, verify, copy, passthrough } = info.setup;
  const { proofs } = info;
  const quiet = [commands, verify, copy, proofs].every((list) => !list.length);
  if (info.trusted || (demo && quiet)) return true;
  const list = (key: string, entries: string[]) =>
    entries.length ? ['', i18next.t(key), ...entries.map((entry) => `  ${entry}`)] : [];
  const message = [
    prompt,
    ...info.files,
    ...list('setup.runs', commands),
    ...list('setup.checks', verify),
    ...list('setup.proves', proofs),
    ...list('setup.copies', copy),
    ...list('setup.passes', passthrough),
    ...list('setup.allows', info.allows.map(patternText)),
  ];
  if (!window.confirm(message.join('\n'))) return false;
  await rpcClient.call('project.trust', { projectId, fingerprint: info.fingerprint });
  return true;
}
