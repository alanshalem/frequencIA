import { useEffect, useState } from 'react';

import { PROVIDER_IDS } from '../../../shared/constants';
import type {
  Effort,
  ModelList,
  ProviderId,
  RoleName,
  RoleSelection,
  Roles,
} from '../../../shared/ipc';
import { call } from '../api';

const ROLE_INFO: { role: RoleName; label: string; hint: string }[] = [
  { role: 'planner', label: 'Planificar', hint: 'Arma el plan: el primer paso de cada pedido.' },
  { role: 'executor', label: 'Ejecutar', hint: 'Llama a las tools de Ableton y corrige errores.' },
  {
    role: 'compactor',
    label: 'Compactar el historial',
    hint: 'Reservado: hoy el historial se compacta en código, sin gastar tokens de un modelo.',
  },
];

const PROVIDER_LABELS: Record<ProviderId, string> = {
  ollama: 'Ollama (local)',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  groq: 'Groq',
};

const EFFORT_LABELS: Record<Effort, string> = { low: 'Bajo', medium: 'Medio', high: 'Alto' };

const field =
  'rounded-[3px] border border-line bg-graphite px-2 py-1.5 focus:border-amber focus:outline-none';

/** Un modelo por rol del agente. "Igual que el principal" = sin modelo propio. */
export function RoleModels({
  roles,
  onChange,
}: {
  roles: Roles;
  onChange: (roles: Roles) => void;
}) {
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 font-condensed font-semibold">Modelo por rol</legend>
      <p className="text-xs text-muted">
        Un modelo más chico para ejecutar tools gasta menos tokens. Cada rol sin elegir usa el
        modelo de arriba.
      </p>
      {ROLE_INFO.map(({ role, label, hint }) => (
        <RoleRow
          key={role}
          label={label}
          hint={hint}
          value={roles[role]}
          onChange={(next) => {
            onChange({ ...roles, [role]: next });
          }}
        />
      ))}
    </fieldset>
  );
}

function RoleRow({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: RoleSelection | null;
  onChange: (next: RoleSelection | null) => void;
}) {
  const [list, setList] = useState<ModelList | null>(null);
  const provider = value?.provider ?? null;

  useEffect(() => {
    if (provider === null) return;
    let active = true;
    call('models:list', { provider })
      .then((result) => {
        if (active) setList(result);
      })
      .catch(() => {
        if (active) setList({ provider, models: [], error: null });
      });
    return () => {
      active = false;
    };
  }, [provider]);

  const models = list?.provider === provider ? list.models : [];
  const current = models.find((option) => option.modelId === value?.modelId);

  const changeProvider = async (next: string): Promise<void> => {
    if (next === '') {
      onChange(null);
      return;
    }
    const options = await call('models:list', { provider: next as ProviderId });
    const first = options.models[0];
    onChange({
      provider: next as ProviderId,
      modelId: first?.modelId ?? '',
      effort: null,
    });
  };

  return (
    <div className="grid gap-1 text-sm">
      <span className="text-muted">{label}</span>
      <div className="grid grid-cols-[9rem_1fr_7rem] gap-2">
        <select
          aria-label={`${label}: proveedor`}
          value={value?.provider ?? ''}
          onChange={(event) => void changeProvider(event.target.value)}
          className={field}
        >
          <option value="">Igual que el principal</option>
          {PROVIDER_IDS.map((id) => (
            <option key={id} value={id}>
              {PROVIDER_LABELS[id]}
            </option>
          ))}
        </select>
        <select
          aria-label={`${label}: modelo`}
          value={value?.modelId ?? ''}
          disabled={value === null}
          onChange={(event) => {
            if (value === null) return;
            const next = models.find((option) => option.modelId === event.target.value);
            onChange({
              ...value,
              modelId: event.target.value,
              effort:
                value.effort !== null && next?.reasoning.includes(value.effort) === true
                  ? value.effort
                  : null,
            });
          }}
          className={field}
        >
          {value !== null && current === undefined && (
            <option value={value.modelId}>{value.modelId}</option>
          )}
          {models.map((option) => (
            <option key={option.modelId} value={option.modelId}>
              {option.label}
            </option>
          ))}
        </select>
        <select
          aria-label={`${label}: razonamiento`}
          value={value?.effort ?? ''}
          disabled={value === null || current === undefined || current.reasoning.length === 0}
          onChange={(event) => {
            if (value !== null) {
              onChange({
                ...value,
                effort: event.target.value === '' ? null : (event.target.value as Effort),
              });
            }
          }}
          className={field}
        >
          <option value="">Por defecto</option>
          {current?.reasoning.map((effort) => (
            <option key={effort} value={effort}>
              {EFFORT_LABELS[effort]}
            </option>
          ))}
        </select>
      </div>
      <p className="text-xs text-muted">{hint}</p>
    </div>
  );
}
