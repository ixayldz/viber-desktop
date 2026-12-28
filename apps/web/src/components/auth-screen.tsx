import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../store/app-store';

export function AuthScreen() {
  const { t } = useTranslation();
  const initialToken = useAppStore((s) => s.token);
  const connecting = useAppStore((s) => s.connecting);
  const authError = useAppStore((s) => s.authError);
  const connectWithToken = useAppStore((s) => s.connectWithToken);
  const [input, setInput] = useState('');

  useEffect(() => {
    if (initialToken) {
      void connectWithToken(initialToken);
    }
  }, [initialToken, connectWithToken]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void connectWithToken(input);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-950 p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-6"
      >
        <div className="brand">
          <img src="/viber-desktop.svg" alt="" />
          Viber Desktop
        </div>
        <div>
          <h1 className="text-base font-semibold text-zinc-100">{t('auth.title')}</h1>
          <p className="mt-1 text-xs text-zinc-400">{t('auth.description')}</p>
        </div>
        <input
          type="password"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t('auth.placeholder')}
          data-testid="auth-token-input"
          className="w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100"
        />
        {authError && (
          <p className="text-xs text-red-400" data-testid="auth-error">
            {authError}
          </p>
        )}
        <button
          type="submit"
          disabled={connecting}
          data-testid="auth-connect-button"
          className="w-full rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
        >
          {connecting ? t('auth.connecting') : t('auth.connect')}
        </button>
      </form>
    </div>
  );
}
