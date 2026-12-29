// What is known about the agents: installed, signed in, how much of the plan is used. Unknown stays unknown.
import { type AgentView, type Availability, PROVIDERS, type Provider, type QuotaWindow } from '@adm/shared';
import type { Keeper } from '../db.ts';
import { Problem } from '../problem.ts';
import { redact } from '../redact.ts';
import type { AgentAdapter, AgentProbe } from './types.ts';

interface Known {
  exe: string | null;
  probe: AgentProbe | null;
  error: string | null;
  checkedAt: string | null;
  quota: { windows: QuotaWindow[]; limitReached: boolean; seenAt: string } | null;
  paused: boolean;
}
const NOTHING: Known = { exe: null, probe: null, error: null, checkedAt: null, quota: null, paused: false };

/** Until when a reached limit holds: the reset of the window that is full, or of the first one to reset. */
export function limitedUntil(windows: QuotaWindow[]): string | null {
  const times = (some: QuotaWindow[]) => some.flatMap(({ resetsAt }) => resetsAt ?? []).sort();
  return times(windows.filter(({ usedPercent }) => usedPercent >= 100)).at(-1) ?? times(windows)[0] ?? null;
}

export function createAgents(keep: Keeper, adapters: Record<Provider, AgentAdapter>, isBusy: (provider: Provider) => boolean, changed: () => void = () => {}) {
  const read = (provider: Provider): Known => ({ ...NOTHING, ...keep.get<Partial<Known>>(`agent:${provider}`, {}) });
  const write = (provider: Provider, news: Partial<Known>) => (keep.set(`agent:${provider}`, { ...read(provider), ...news }), changed());
  const checking = new Map<Provider, Promise<void>>();

  /** Whether the limit was reached and has not been reset since. */
  const isLimited = ({ quota }: Known, now = Date.now()) => {
    if (!quota?.limitReached) return false;
    const until = limitedUntil(quota.windows);
    return until === null || Date.parse(until) > now;
  };
  function view(provider: Provider): AgentView {
    const known = read(provider);
    const { exe, probe, error, checkedAt, paused } = known;
    const windows = known.quota?.windows.filter(({ resetsAt }) => !resetsAt || Date.parse(resetsAt) > Date.now()) ?? [];
    const availability: Availability = paused ? 'PAUSED' : !checkedAt ? 'UNKNOWN' : !exe ? 'NOT_INSTALLED' : error || probe?.problem ? 'ERROR'
      : probe?.signedIn === false ? 'AUTH_REQUIRED' : isLimited(known) ? 'QUOTA_EXHAUSTED' : isBusy(provider) ? 'BUSY' : probe?.signedIn ? 'AVAILABLE' : 'UNKNOWN';
    const off = keep.get<string[]>('models:off', []);
    return {
      provider, availability, paused, checkedAt, detail: error ?? probe?.problem ?? null, version: probe?.version ?? null, executable: exe, plan: probe?.plan ?? null,
      quota: known.quota && windows.length ? { windows, seenAt: known.quota.seenAt } : null,
      models: (probe?.models ?? []).map((entry) => ({ ...entry, enabled: !off.includes(`${provider}/${entry.model}`) })),
    };
  }
  async function check(provider: Provider) {
    const checkedAt = new Date().toISOString();
    const exe = await adapters[provider].find();
    if (!exe) return write(provider, { exe, probe: null, error: null, checkedAt });
    try {
      const probe = await adapters[provider].probe(exe);
      // A provider that answers without a quota (Claude) keeps what its last run said.
      write(provider, { exe, probe, error: null, checkedAt, ...(probe.quota ? { quota: { ...probe.quota, seenAt: checkedAt } } : {}) });
    } catch (error) {
      write(provider, { exe, error: redact(String((error as Error).message)).slice(0, 400), checkedAt });
    }
  }

  return {
    view,
    list: () => PROVIDERS.map(view),
    /** Asks the tools again; two questions at once become one. */
    refresh(provider: Provider) {
      const running = checking.get(provider) ?? check(provider).finally(() => checking.delete(provider));
      checking.set(provider, running);
      return running;
    },
    setPaused: (provider: Provider, paused: boolean) => write(provider, { paused }),
    setQuota: (provider: Provider, windows: QuotaWindow[], limitReached: boolean) => write(provider, { quota: { windows, limitReached, seenAt: new Date().toISOString() } }),
    /** A run failed on the limit of the plan, whatever the last numbers said. */
    limitHit: (provider: Provider) => write(provider, { quota: { seenAt: new Date().toISOString(), windows: read(provider).quota?.windows ?? [], limitReached: true } }),
    setModel(provider: Provider, model: string, enabled: boolean) {
      const name = `${provider}/${model}`;
      const off = keep.get<string[]>('models:off', []).filter((entry) => entry !== name);
      keep.set('models:off', enabled ? off : [...off, name]);
      changed();
    },
    /** Refuses an agent, a model or an effort that cannot be used. */
    choose({ provider, model, effort }: { provider: Provider; model: string; effort: string | null }) {
      const agent = view(provider);
      if (agent.paused) throw new Problem(409, 'Agent นี้ถูกพักไว้ เปิดใช้งานก่อนที่หน้า Agents');
      const entry = agent.models.find((known) => known.model === model && known.enabled);
      if (!entry) throw new Problem(400, 'ไม่มีโมเดลนี้ หรือปิดไว้');
      if (effort && !entry.efforts.includes(effort)) throw new Problem(400, 'โมเดลนี้ไม่รองรับระดับ effort ที่เลือก');
    },
    /** Where the program is right now: an update moves it. */
    async program(provider: Provider) {
      const exe = await adapters[provider].find();
      if (!exe) throw new Problem(409, 'ไม่พบโปรแกรมของ agent นี้ในเครื่อง', 'NOT_INSTALLED');
      return exe;
    },
    /** Whether a waiting run may start now. */
    accepts: (provider: Provider) => !read(provider).paused && !isLimited(read(provider)),
  };
}
export type Agents = ReturnType<typeof createAgents>;
