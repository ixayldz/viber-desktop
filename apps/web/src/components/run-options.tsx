import type {
  ModelInfo,
  NetworkMode,
  PolicyMode,
  ProviderId,
  ReasoningEffort,
  TeamMember,
} from '@viber-desktop/contracts';
import { ReasoningEffortSchema } from '@viber-desktop/contracts';
import { Plus, X } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { teamPresets } from '../lib/team-presets';
import { useAppStore } from '../store/app-store';

export interface RunOptions {
  provider: ProviderId;
  model?: string;
  reasoningEffort?: ReasoningEffort;
  policy: PolicyMode;
  network: NetworkMode;
  worktree: boolean;
  team: TeamMember[];
}
// Page reads still ask first. For Codex the setting also opens the network of its sandbox.
export const defaultNetwork = (provider: ProviderId): NetworkMode =>
  provider === 'claude' || provider === 'acp' ? 'on' : 'off';
const order: ProviderId[] = ['claude', 'codex', 'acp', 'mock'];

const key = 'viber-desktop.run';
export function loadOptions(): RunOptions {
  const { providers } = useAppStore.getState();
  const usable = (id: ProviderId | undefined) =>
    providers.some((p) => p.provider === id && p.installed && p.authenticated !== false);
  let saved: Partial<RunOptions> = {};
  try {
    saved = JSON.parse(localStorage.getItem(key) ?? '{}');
  } catch {
    // A damaged entry only loses the last choice.
  }
  if (saved.provider && usable(saved.provider))
    return {
      policy: 'supervised',
      network: 'off',
      worktree: true,
      team: [],
      ...saved,
    } as RunOptions;
  const provider = order.find(usable) ?? 'mock';
  return {
    provider,
    policy: 'supervised',
    network: defaultNetwork(provider),
    worktree: provider !== 'mock',
    team: [],
  };
}
export const saveOptions = (options: RunOptions) =>
  localStorage.setItem(key, JSON.stringify(options));

export function useModels(): Record<string, ModelInfo[]> {
  const providers = useAppStore((s) => s.providers);
  const models = useAppStore((s) => s.modelsByProvider);
  const loadModels = useAppStore((s) => s.loadModels);
  useEffect(() => {
    for (const { provider, installed, authenticated } of providers)
      if (
        installed &&
        authenticated !== false &&
        !useAppStore.getState().modelsByProvider[provider]
      )
        void loadModels(provider).catch(() => {});
  }, [providers, loadModels]);
  return models;
}
export function useModelLabel() {
  const { t } = useTranslation();
  const models = useAppStore((s) => s.modelsByProvider);
  return ({ provider, model }: { provider: ProviderId; model?: string }) =>
    (model && (models[provider]?.find((m) => m.id === model)?.label ?? model)) ||
    t('providerNames.' + provider);
}

// Every model of every signed-in provider in one list. The first entry of a group is the
// provider's own default.
export function ModelSelect({
  value,
  onChange,
  label,
  demo,
  only,
}: {
  value: { provider: ProviderId; model?: string };
  onChange: (value: { provider: ProviderId; model?: string }) => void;
  label: string;
  demo?: boolean;
  only?: ProviderId;
}) {
  const { t } = useTranslation();
  const providers = useAppStore((s) => s.providers);
  const models = useModels();
  const shown = order.filter(
    (id) =>
      (!only || id === only) &&
      (demo === undefined || (id === 'mock') === demo) &&
      (id === value.provider || providers.some((p) => p.provider === id && p.installed)),
  );
  return (
    <select
      data-model
      aria-label={label}
      title={label}
      value={`${value.provider}|${value.model ?? ''}`}
      onChange={(e) => {
        const [provider = '', model] = e.target.value.split('|');
        onChange({ provider: provider as ProviderId, ...(model ? { model } : {}) });
      }}
    >
      {shown.map((id) => {
        const entry = providers.find((p) => p.provider === id);
        const list = models[id] ?? [];
        const missing =
          value.provider === id && value.model && !list.some((m) => m.id === value.model);
        return (
          <optgroup
            key={id}
            label={
              t('providerNames.' + id) +
              (entry?.authenticated === false ? ` · ${t('flow.login')}` : '')
            }
          >
            <option value={`${id}|`}>{t('providerNames.' + id)}</option>
            {missing && <option value={`${id}|${value.model}`}>{value.model}</option>}
            {list.map((m) => (
              <option key={m.id} value={`${id}|${m.id}`} title={m.description}>
                {m.label}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}
export function EffortSelect({
  provider,
  model,
  value,
  onChange,
}: {
  provider: ProviderId;
  model?: string;
  value?: ReasoningEffort;
  onChange: (value: ReasoningEffort | undefined) => void;
}) {
  const { t } = useTranslation();
  const list = useAppStore((s) => s.modelsByProvider[provider]);
  const capable = useAppStore((s) => s.providers).find((p) => p.provider === provider)?.capabilities
    .reasoningEffort;
  const info = model ? list?.find((m) => m.id === model) : list?.[0];
  if (!(info?.supportsReasoningEffort ?? capable)) return null;
  return (
    <select
      aria-label={t('desk.effort')}
      title={t('desk.effort')}
      value={value ?? ''}
      onChange={(e) => onChange(ReasoningEffortSchema.safeParse(e.target.value).data)}
    >
      <option value="">{t('desk.effort')}</option>
      {(info?.efforts ?? ReasoningEffortSchema.options).map((o) => (
        <option key={o} value={o}>
          {t('effort.' + o)}
        </option>
      ))}
    </select>
  );
}
export function PolicySelect({
  provider,
  value,
  attended = true,
  onChange,
}: {
  provider: ProviderId;
  value: PolicyMode;
  // Automatic mode counts on somebody to answer the risky questions.
  attended?: boolean;
  onChange: (value: PolicyMode) => void;
}) {
  const { t } = useTranslation();
  const modes = [
    ['supervised', 'desk.safe'],
    ['auto_edits', 'desk.auto'],
    ...(attended ? [['auto', 'desk.automatic']] : []),
    ...(provider === 'acp' ? [] : [['read_only', 'desk.read']]),
  ] as Array<[PolicyMode, string]>;
  return (
    <select
      aria-label={t('composer.policy')}
      title={t(value === 'auto' ? 'desk.automaticHint' : 'composer.policy')}
      value={value}
      onChange={(e) => onChange(e.target.value as PolicyMode)}
    >
      {modes.map(([mode, label]) => (
        <option key={mode} value={mode}>
          {t(label)}
        </option>
      ))}
    </select>
  );
}
export function TeamEditor({
  lead,
  team,
  onChange,
}: {
  lead: { provider: ProviderId; model?: string };
  team: TeamMember[];
  onChange: (team: TeamMember[]) => void;
}) {
  const { t } = useTranslation();
  const label = useModelLabel();
  const demo = lead.provider === 'mock';
  const providers = useAppStore((s) => s.providers);
  const ready = providers.filter((p) => p.installed && p.authenticated).map((p) => p.provider);
  const presets = Object.entries(teamPresets(lead.provider, ready));
  const set = (at: number, next: TeamMember) => onChange(team.map((m, i) => (i === at ? next : m)));
  return (
    <div className="team-editor" data-testid="team-editor">
      <p>
        {t('team.lead')} <strong>{label(lead)}</strong> · {t('team.hint')}
      </p>
      {!demo && (
        <div className="team-presets">
          <span>{t('team.presets')}</span>
          {presets.map(([id, members]) => (
            <button
              key={id}
              type="button"
              className="chip"
              title={t(`team.preset.${id}Hint`)}
              onClick={() => onChange(members)}
            >
              {t(`team.preset.${id}`)}
            </button>
          ))}
        </div>
      )}
      {team.map((member, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity besides their place.
        <div className="team-row" key={i}>
          <span>{i + 1}</span>
          <ModelSelect
            label={`${t('team.worker')} ${i + 1}`}
            demo={demo}
            value={member}
            onChange={(m) =>
              set(i, {
                ...m,
                ...(member.role ? { role: member.role } : {}),
                ...(member.note ? { note: member.note } : {}),
              })
            }
          />
          <EffortSelect
            provider={member.provider}
            model={member.model}
            value={member.reasoningEffort}
            onChange={(reasoningEffort) => set(i, { ...member, reasoningEffort })}
          />
          {!demo && (
            <select
              aria-label={`${t('team.role')} ${i + 1}`}
              title={t(member.role === 'verify' ? 'team.verifyHint' : 'team.role')}
              value={member.role ?? ''}
              onChange={(e) =>
                set(i, { ...member, role: (e.target.value || undefined) as TeamMember['role'] })
              }
            >
              <option value="">{t('team.any')}</option>
              <option value="implement">{t('team.implement')}</option>
              <option value="verify">{t('team.verify')}</option>
            </select>
          )}
          <input
            value={member.note ?? ''}
            maxLength={200}
            placeholder={t('team.note')}
            aria-label={`${t('team.note')} ${i + 1}`}
            onChange={(e) => set(i, { ...member, note: e.target.value || undefined })}
          />
          <button
            type="button"
            aria-label={`${t('flow.remove')} ${i + 1}`}
            onClick={() => onChange(team.filter((_, n) => n !== i))}
          >
            <X />
          </button>
        </div>
      ))}
      {team.length < 6 && (
        <button
          type="button"
          onClick={() => onChange([...team, { provider: demo ? 'mock' : lead.provider }])}
        >
          <Plus /> {t('team.add')}
        </button>
      )}
    </div>
  );
}
