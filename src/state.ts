import { useEffect, useReducer } from 'react';
import { ITEMS, RESOURCES } from './data/game';
import { BUILD_STEP, SURVIVAL_STATUSES, addStatus, autoFill, bankLeft, fitWatch, planForDay, projectCitizen, statusRefusal, watcherCap } from './engine/rules';
import type { Citizen, DayTown, Plan, ScenarioSet, Town, Watcher } from './engine/types';

export type Where = { kind: 'bank' } | { kind: 'watcher'; citizenId: string };

export type Action =
  | { type: 'load'; plan: Plan }
  | { type: 'town'; patch: Partial<Town> }
  | { type: 'upsertCitizen'; citizen: Citizen }
  | { type: 'deleteCitizen'; id: string }
  | { type: 'addWatcher'; citizenId: string; before?: string }
  | { type: 'removeWatcher'; citizenId: string }
  | { type: 'moveItem'; itemId: string; from: Where; to: Where; count?: number }
  | { type: 'addStatus'; citizenId: string; status: string }
  | { type: 'removeStatus'; citizenId: string; status: string }
  | { type: 'setBank'; itemId: string; count: number }
  | { type: 'autoFill' }
  | { type: 'clearWatch' }
  | { type: 'toggleSeason'; citizenId: string; day: number; on: boolean }
  | { type: 'seasonRange'; from: number; to: number }
  | { type: 'setStock'; resource: string; count: number }
  /** an action made while looking at a later day's watch (see onDay below) */
  | { type: 'onDay'; day: number; action: Action }
  /** several changes as one (e.g. a status passed from one citizen to another) */
  | { type: 'batch'; actions: Action[] }
  /** plans a building / level from a later day on (null: not planned) */
  | { type: 'build'; key: string; day: number | null }
  // scenarios: other versions of a day's watch. `firstName` names the current watch if the day had none yet.
  | { type: 'scenarioNew'; day: number; copy: boolean; name: string; firstName: string }
  | { type: 'scenarioSwitch'; day: number; index: number }
  | { type: 'scenarioRename'; day: number; index: number; name: string; firstName: string }
  | { type: 'scenarioDelete'; day: number; index: number }
  /** attack / town defense of a day; null clears a later day's value (back to the suggestion / inherited) */
  | { type: 'dayTown'; day: number; patch: { [K in keyof DayTown]?: number | null } };

/** Actions that change that day's watch; on a later day they are played on planForDay and written back. */
const DAY_ACTIONS = new Set<Action['type']>(['addWatcher', 'removeWatcher', 'moveItem', 'autoFill', 'clearWatch']);

function onDay(plan: Plan, day: number, a: Action): Plan {
  if (day <= plan.town.day) return reducer(plan, a);
  // statuses of a later day are projected from tonight's; only survival statuses (drunk, guard dog…) are planned
  if (a.type === 'addStatus' || a.type === 'removeStatus') return planStatus(plan, day, a);
  if (a.type === 'onDay') return plan;
  if (a.type === 'batch') return a.actions.reduce((p, x) => onDay(p, day, x), plan);
  if (!DAY_ACTIONS.has(a.type)) return reducer(plan, a); // bank, stock, citizens: shared by every day
  return writeDay(plan, day, reducer(planForDay(plan, day), a).watch);
}

/** Passes a status from one citizen to another. */
export const transferStatus = (from: string, to: string, status: string): Action => ({
  type: 'batch', actions: [{ type: 'removeStatus', citizenId: from, status }, { type: 'addStatus', citizenId: to, status }],
});

/** Plans (or unplans) a survival status for a citizen on a later day. */
function planStatus(plan: Plan, day: number, a: Extract<Action, { type: 'addStatus' | 'removeStatus' }>): Plan {
  const cur = plan.dayStatus?.[day]?.[a.citizenId] ?? [];
  let next: string[];
  if (a.type === 'removeStatus') {
    if (!cur.includes(a.status)) return plan;
    next = cur.filter((s) => s !== a.status);
  } else {
    const c = plan.citizens.find((x) => x.id === a.citizenId);
    if (!c || !SURVIVAL_STATUSES.includes(a.status) || statusRefusal(projectCitizen(plan, c, day).statuses, a.status)) return plan;
    next = addStatus(cur, a.status) ?? cur;
  }
  const forDay = { ...plan.dayStatus?.[day], [a.citizenId]: next };
  if (!next.length) delete forDay[a.citizenId];
  const dayStatus: Record<string, Record<string, string[]>> = { ...plan.dayStatus, [day]: forDay };
  if (!Object.keys(forDay).length) delete dayStatus[day];
  return { ...plan, dayStatus };
}

/** The watch of a day: tonight's, or a later one from the season plan. */
const dayWatchOf = (plan: Plan, day: number) => planForDay(plan, day).watch;

/** Sets the watch of a day: tonight's watch, or for a later day who watches (plan.season) and their items. */
function writeDay(plan: Plan, day: number, watch: Watcher[]): Plan {
  if (day <= plan.town.day) return { ...plan, watch: fitWatch(watch, plan) };
  const on = new Set(watch.map((w) => w.citizenId));
  const season = { ...plan.season };
  for (const c of plan.citizens) {
    const days = new Set(season[c.id] ?? []);
    if (on.has(c.id) === days.has(day)) continue;
    if (on.has(c.id)) days.add(day); else days.delete(day);
    season[c.id] = [...days].sort((x, y) => x - y);
  }
  const dayWatch: Record<string, Watcher[]> = { ...plan.dayWatch, [day]: watch };
  if (!watch.length) delete dayWatch[day];
  return { ...plan, season, dayWatch };
}

function scenarios(plan: Plan, a: Extract<Action, { type: `scenario${string}` }>): Plan {
  const cur = plan.scenarios?.[a.day];
  const set: ScenarioSet = cur
    ? { active: cur.active, list: cur.list.map((s) => ({ ...s })) }
    : { active: 0, list: [{ name: 'firstName' in a ? a.firstName : '?', watch: [] }] };
  const save = (p: Plan, s: ScenarioSet) => ({ ...p, scenarios: { ...p.scenarios, [a.day]: s } });
  // the active scenario's watch is the live one: copy it in before leaving it
  set.list[set.active].watch = dayWatchOf(plan, a.day);
  switch (a.type) {
    case 'scenarioNew': {
      set.list.push({ name: a.name, watch: a.copy ? set.list[set.active].watch : [] });
      set.active = set.list.length - 1;
      return save(writeDay(plan, a.day, set.list[set.active].watch), set);
    }
    case 'scenarioSwitch': {
      if (!set.list[a.index] || a.index === set.active) return plan;
      set.active = a.index;
      return save(writeDay(plan, a.day, set.list[a.index].watch), set);
    }
    case 'scenarioRename': {
      if (!set.list[a.index] || !a.name.trim()) return plan;
      set.list[a.index].name = a.name.trim();
      return save(plan, set);
    }
    case 'scenarioDelete': {
      if (set.list.length < 2 || !set.list[a.index]) return plan;
      let p = plan;
      if (a.index === set.active) {
        set.active = a.index === 0 ? 1 : a.index - 1;
        p = writeDay(plan, a.day, set.list[set.active].watch);
      }
      set.list.splice(a.index, 1);
      if (set.active > a.index) set.active--;
      return save(p, set);
    }
  }
}

const addItems = (items: Record<string, number>, id: string, n: number) => {
  const out = { ...items, [id]: (items[id] ?? 0) + n };
  if (out[id] <= 0) delete out[id];
  return out;
};

export function reducer(plan: Plan, a: Action): Plan {
  switch (a.type) {
    case 'load':
      return a.plan;
    case 'town':
      return { ...plan, town: { ...plan.town, ...a.patch } };
    case 'upsertCitizen': {
      const exists = plan.citizens.some((c) => c.id === a.citizen.id);
      const citizens = exists ? plan.citizens.map((c) => (c.id === a.citizen.id ? a.citizen : c)) : [...plan.citizens, a.citizen];
      return { ...plan, citizens };
    }
    case 'deleteCitizen': {
      const season = { ...plan.season };
      delete season[a.id];
      const dayWatch = Object.fromEntries(Object.entries(plan.dayWatch ?? {}).map(([d, l]) => [d, l.filter((w) => w.citizenId !== a.id)]));
      const dayStatus = Object.fromEntries(Object.entries(plan.dayStatus ?? {}).map(([d, m]) => [d, Object.fromEntries(Object.entries(m).filter(([id]) => id !== a.id))]));
      return { ...plan, citizens: plan.citizens.filter((c) => c.id !== a.id), watch: plan.watch.filter((w) => w.citizenId !== a.id), season, dayWatch, dayStatus };
    }
    case 'addWatcher': {
      if (plan.watch.some((w) => w.citizenId === a.citizenId)) {
        if (!a.before || a.before === a.citizenId) return plan;
        const moving = plan.watch.find((w) => w.citizenId === a.citizenId)!;
        const rest = plan.watch.filter((w) => w.citizenId !== a.citizenId);
        const i = rest.findIndex((w) => w.citizenId === a.before);
        rest.splice(i < 0 ? rest.length : i, 0, moving);
        return { ...plan, watch: rest };
      }
      if (plan.watch.length >= watcherCap(plan.town)) return plan;
      const w: Watcher = { citizenId: a.citizenId, items: {} };
      const watch = [...plan.watch];
      const i = a.before ? watch.findIndex((x) => x.citizenId === a.before) : -1;
      watch.splice(i < 0 ? watch.length : i, 0, w);
      return { ...plan, watch };
    }
    case 'removeWatcher':
      return { ...plan, watch: plan.watch.filter((w) => w.citizenId !== a.citizenId) };
    case 'moveItem': {
      const n = a.count ?? 1;
      if (a.from.kind === 'bank' && a.to.kind === 'bank') return plan;
      if (a.from.kind === 'watcher' && a.to.kind === 'watcher' && a.from.citizenId === a.to.citizenId) return plan;
      let watch = plan.watch;
      if (a.from.kind === 'watcher') {
        const fromId = a.from.citizenId;
        watch = watch.map((w) => (w.citizenId === fromId ? { ...w, items: addItems(w.items, a.itemId, -n) } : w));
      } else if ((bankLeft(plan)[a.itemId] ?? 0) < n) return plan;
      if (a.to.kind === 'watcher') {
        const toId = a.to.citizenId;
        watch = watch.map((w) => (w.citizenId === toId ? { ...w, items: addItems(w.items, a.itemId, n) } : w));
      }
      return { ...plan, watch };
    }
    case 'addStatus': {
      const citizens = plan.citizens.map((c) => {
        if (c.id !== a.citizenId) return c;
        const next = addStatus(c.statuses, a.status);
        return next ? { ...c, statuses: next } : c;
      });
      return { ...plan, citizens };
    }
    case 'removeStatus':
      return { ...plan, citizens: plan.citizens.map((c) => (c.id === a.citizenId ? { ...c, statuses: c.statuses.filter((s) => s !== a.status) } : c)) };
    case 'setBank': {
      const bank = { ...plan.bank, [a.itemId]: Math.max(0, a.count) };
      if (!bank[a.itemId]) delete bank[a.itemId];
      // take back items the bank no longer has
      let watch = plan.watch;
      let over = Object.values(watch).reduce((s, w) => s + (w.items[a.itemId] ?? 0), 0) - (bank[a.itemId] ?? 0);
      if (over > 0) {
        watch = [...watch].reverse().map((w) => {
          const has = w.items[a.itemId] ?? 0;
          const take = Math.min(has, over);
          over -= take;
          return take ? { ...w, items: addItems(w.items, a.itemId, -take) } : w;
        }).reverse();
      }
      return { ...plan, bank, watch };
    }
    case 'autoFill':
      return { ...plan, watch: autoFill(plan) };
    case 'clearWatch':
      return { ...plan, watch: [] };
    case 'toggleSeason': {
      const days = new Set(plan.season[a.citizenId] ?? []);
      if (a.on) days.add(a.day); else days.delete(a.day);
      const dayWatch: Record<string, Watcher[]> = { ...plan.dayWatch };
      if (!a.on && dayWatch[a.day]) dayWatch[a.day] = dayWatch[a.day].filter((w) => w.citizenId !== a.citizenId); // its items go back
      return { ...plan, season: { ...plan.season, [a.citizenId]: [...days].sort((x, y) => x - y) }, dayWatch };
    }
    case 'setStock':
      return { ...plan, stock: { ...plan.stock, [a.resource]: Math.max(0, Math.floor(a.count) || 0) } };
    case 'build': {
      const builds = { ...plan.builds };
      if (a.day === null || a.day <= plan.town.day || !BUILD_STEP.has(a.key)) delete builds[a.key];
      else builds[a.key] = a.day;
      return { ...plan, builds };
    }
    case 'batch':
      return a.actions.reduce(reducer, plan);
    case 'onDay':
      return onDay(plan, a.day, a.action);
    case 'dayTown': {
      const clean = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? v : Math.max(0, Math.round(v)));
      if (a.day <= plan.town.day) {
        const patch = Object.fromEntries(Object.entries(a.patch).map(([k, v]) => [k, clean(v)]).filter(([, v]) => typeof v === 'number'));
        const town = { ...plan.town, ...patch };
        // tonight's attack is typed as one value (the maximum): the minimum never goes above it
        if (town.attackMin > town.attackMax) town.attackMin = town.attackMax;
        return { ...plan, town };
      }
      const cur: DayTown = { ...plan.dayTown?.[a.day] };
      for (const [k, v] of Object.entries(a.patch) as [keyof DayTown, number | null][]) {
        const c = clean(v);
        if (typeof c === 'number') cur[k] = c; else delete cur[k];
      }
      const dayTown: Record<string, DayTown> = { ...plan.dayTown, [a.day]: cur };
      if (!Object.keys(cur).length) delete dayTown[a.day];
      return { ...plan, dayTown };
    }
    case 'scenarioNew':
    case 'scenarioSwitch':
    case 'scenarioRename':
    case 'scenarioDelete':
      return scenarios(plan, a);
    case 'seasonRange':
      return { ...plan, seasonRange: { from: a.from, to: a.to } };
  }
}

// ---------- persistence & sharing ----------
const KEY = 'galawatch.plan.v1';

export const emptyTown = (): Town => ({
  name: '', day: 1, type: 'normal', attackMin: 0, attackMax: 0, townDef: 0, roundPath: 0, adjust: -1,
  armory: false, ikea: false, petShop: false, gutters: false, grinder: false, guardroom: false, sprinkler: false,
  gasGun: false, trebuchet: false,
});

export const emptyPlan = (): Plan => ({ version: 1, town: emptyTown(), citizens: [], watch: [], bank: {}, season: {} });

/** Fills missing fields so older or hand-made plans still load. */
const cleanWatch = (l: Watcher[] | undefined, ids: Set<string>): Watcher[] =>
  (Array.isArray(l) ? l : []).filter((w) => ids.has(w.citizenId)).map((w) => ({
    citizenId: w.citizenId,
    items: Object.fromEntries(Object.entries(w.items ?? {}).filter(([k, v]) => ITEMS.has(k) && Number(v) > 0).map(([k, v]) => [k, Number(v)])),
  }));

export function normalize(p: unknown): Plan | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Partial<Plan>;
  if (!Array.isArray(o.citizens)) return null;
  const citizens: Citizen[] = o.citizens.map((c, i) => ({
    id: String(c.id ?? `c${i}`), name: String(c.name ?? '?'), profession: c.profession ?? 'basic',
    pastWatches: Number(c.pastWatches) || 0, baths: Number(c.baths) || 0,
    statuses: Array.isArray(c.statuses) ? c.statuses.map(String) : [], strategy: Number.isFinite(c.strategy) ? Number(c.strategy) : -1,
    proLegacy: !!c.proLegacy, ghoul: !!c.ghoul, away: !!c.away, slots: Number.isFinite(c.slots) ? Number(c.slots) : 4,
  }));
  const ids = new Set(citizens.map((c) => c.id));
  const bank: Record<string, number> = {};
  for (const [k, v] of Object.entries(o.bank ?? {})) if (ITEMS.has(k) && Number(v) > 0) bank[k] = Number(v);
  return {
    version: 1,
    town: { ...emptyTown(), ...(o.town ?? {}) },
    citizens,
    bank,
    watch: cleanWatch(o.watch, ids),
    dayWatch: Object.fromEntries(Object.entries(o.dayWatch ?? {}).filter(([d]) => Number.isFinite(Number(d))).map(([d, l]) => [d, cleanWatch(l, ids)])),
    dayTown: Object.fromEntries(Object.entries(o.dayTown ?? {}).filter(([d]) => Number.isFinite(Number(d))).map(([d, v]) => [d,
      Object.fromEntries(Object.entries(v ?? {}).filter(([k, x]) => ['attackMin', 'attackMax', 'townDef', 'dump'].includes(k) && Number.isFinite(Number(x))).map(([k, x]) => [k, Number(x)]))])),
    scenarios: Object.fromEntries(Object.entries(o.scenarios ?? {})
      .filter(([d, s]) => Number.isFinite(Number(d)) && s && Array.isArray(s.list) && s.list.length > 0)
      .map(([d, s]) => {
        const list = s.list.map((x, i) => ({ name: String(x?.name ?? `#${i + 1}`), watch: cleanWatch(x?.watch, ids) }));
        return [d, { active: Math.min(Math.max(0, Number(s.active) || 0), list.length - 1), list }];
      })),
    dayStatus: Object.fromEntries(Object.entries(o.dayStatus ?? {}).filter(([d]) => Number.isFinite(Number(d))).map(([d, m]) => [d,
      Object.fromEntries(Object.entries(m ?? {}).filter(([id, l]) => ids.has(id) && Array.isArray(l))
        .map(([id, l]) => [id, (l as unknown[]).filter((s): s is string => typeof s === 'string' && SURVIVAL_STATUSES.includes(s))]))])),
    builds: Object.fromEntries(Object.entries(o.builds ?? {}).filter(([k, d]) => BUILD_STEP.has(k) && Number.isFinite(Number(d))).map(([k, d]) => [k, Number(d)])),
    season: Object.fromEntries(Object.entries(o.season ?? {}).filter(([k]) => ids.has(k))),
    stock: Object.fromEntries(Object.entries(o.stock ?? {}).filter(([k, v]) => RESOURCES.has(k) && Number(v) >= 0).map(([k, v]) => [k, Number(v)])),
    ...(o.seasonRange && Number.isFinite(o.seasonRange.from) && Number.isFinite(o.seasonRange.to)
      ? { seasonRange: { from: Number(o.seasonRange.from), to: Number(o.seasonRange.to) } } : {}),
  };
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export async function encodePlan(plan: Plan): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(plan));
  return b64url(await pipe(json, new CompressionStream('deflate-raw')));
}

export async function decodePlan(s: string): Promise<Plan | null> {
  try {
    const bytes = await pipe(unb64url(s), new DecompressionStream('deflate-raw'));
    return normalize(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

function loadLocal(): Plan | null {
  try {
    const s = localStorage.getItem(KEY);
    return s ? normalize(JSON.parse(s)) : null;
  } catch {
    return null;
  }
}

export function usePlan(demo: () => Plan) {
  const [plan, dispatch] = useReducer(reducer, undefined, () => loadLocal() ?? demo());
  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(plan)); } catch { /* storage full or disabled */ }
  }, [plan]);
  // shared link: #p=<compressed plan>
  useEffect(() => {
    const m = location.hash.match(/^#p=([A-Za-z0-9_-]+)$/);
    if (!m) return;
    decodePlan(m[1]).then((p) => {
      if (p) dispatch({ type: 'load', plan: p });
      history.replaceState(null, '', location.pathname + location.search);
    });
  }, []);
  return [plan, dispatch] as const;
}
