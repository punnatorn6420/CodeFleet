import { type AgentView, type Availability, PROVIDER_LABEL, type Provider } from '@adm/shared';
import { useState } from 'react';
import { AVAILABILITY, Label, Mark, Trouble } from './ui.tsx';

export interface Choice {
  provider: Provider;
  model: string;
  effort: string | null;
}
const CLOSED: Availability[] = ['NOT_INSTALLED', 'AUTH_REQUIRED', 'PAUSED', 'ERROR'];

/** Who shall do it. Begins with `first`, or else with the agent of last time and its usual model. */
export function useChoice(agents: AgentView[], first?: Choice) {
  const [provider, setProvider] = useState<Provider>(() => first?.provider ?? (localStorage.getItem('provider') === 'codex' ? 'codex' : 'claude'));
  const [picked, setPicked] = useState<Partial<Record<Provider, Omit<Choice, 'provider'>>>>(() => (first ? { [first.provider]: first } : {}));
  const agent = agents.find((entry) => entry.provider === provider)!;
  const models = agent.models.filter(({ enabled }) => enabled);
  const model = models.find((entry) => entry.model === picked[provider]?.model) ?? models.find(({ isDefault }) => isDefault) ?? models[0];
  const wish = picked[provider]?.effort;
  const effort = wish && model?.efforts.includes(wish) ? wish : null;
  const choice: Choice | null = model && !CLOSED.includes(agent.availability) ? { provider, model: model.model, effort } : null;
  return {
    agents, agent, models, model, choice, effort,
    setProvider: (to: Provider) => (setProvider(to), localStorage.setItem('provider', to)),
    pick: (news: Omit<Choice, 'provider'>) => setPicked((old) => ({ ...old, [provider]: news })),
  };
}

export function AgentPicker({ agents, agent, models, model, effort, choice, setProvider, pick, narrow }: ReturnType<typeof useChoice> & { narrow?: boolean }) {
  return (
    <div className={`grid min-w-0 items-end gap-3 ${narrow ? '' : 'md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] md:gap-4'}`}>
      <fieldset className="grid min-w-0 gap-1">
        <legend className="mb-1 text-[13px] text-soft">Agent</legend>
        <div className="flex rounded-md border border-line p-0.5">
          {agents.map((entry) => (
            <label key={entry.provider} className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded px-3 py-1 whitespace-nowrap has-focus-visible:outline-2 ${entry === agent ? 'bg-sunk font-medium' : 'text-soft'}`} title={AVAILABILITY[entry.availability].label}>
              <input type="radio" name="provider" className="sr-only" checked={entry === agent} onChange={() => setProvider(entry.provider)} />
              <Mark provider={entry.provider} />{PROVIDER_LABEL[entry.provider]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className={narrow ? 'grid grid-cols-2 gap-3' : 'contents'}>
        <Label text="โมเดล">
          <select value={model?.model ?? ''} disabled={!model} onChange={(event) => pick({ model: event.target.value, effort })}>
            {models.map((entry) => <option key={entry.model} value={entry.model}>{entry.label}</option>)}
          </select>
        </Label>
        <Label text="ระดับการคิด">
          <select value={effort ?? ''} disabled={!model} onChange={(event) => pick({ model: model!.model, effort: event.target.value || null })}>
            <option value="">ค่าเริ่มต้น</option>
            {model?.efforts.map((level) => <option key={level}>{level}</option>)}
          </select>
        </Label>
      </div>
      {!choice && <div className="md:col-span-full"><Trouble>{PROVIDER_LABEL[agent.provider]}: {models.length ? AVAILABILITY[agent.availability].label : 'ไม่มีโมเดลที่เปิดใช้'}{agent.detail && ` – ${agent.detail}`}</Trouble></div>}
      {agent.availability === 'QUOTA_EXHAUSTED' && <p className="text-[13px] text-warn md:col-span-full">โควตาของ {PROVIDER_LABEL[agent.provider]} หมดอยู่ งานจะรอคิวจนโควตารีเซ็ต</p>}
    </div>
  );
}
