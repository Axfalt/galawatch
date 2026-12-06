import { useEffect, useMemo, useReducer, useRef } from 'react';
import { ITEMS, RESOURCES, STATUSES } from './data/game';
import { BATH, BUILD_STEP, PLAN_STATUSES, addStatus, autoFill, bankLeft, bankable, carriedOf, dealOut, heavyRoom, personalRefusal, fitWatch, implicitDraws, ownItems, planForDay, projectCitizen, rawWatch, statusRefusal, tamerOnly, townForDay, watcherCap } from './engine/rules';
import type { Citizen, DayTown, OwnPart, Plan, ScenarioSet, Town, TownFile, Watcher } from './engine/types';
import type { Mode } from './settings';

/** bank: the day's stock (drawn for that day); city: the town's spare copies (not drawn); watcher: carried. */
export type Where = { kind: 'bank' } | { kind: 'city' } | { kind: 'watcher'; citizenId: string };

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
  /** hands out what the day drew but nobody carries yet (a day action) */
  | { type: 'dealOut' }
  | { type: 'clearWatch' }
  | { type: 'toggleSeason'; citizenId: string; day: number; on: boolean }
  | { type: 'seasonRange'; from: number; to: number }
  /** the day the town is at (without the API): never before the plan's start day */
  | { type: 'currentDay'; day: number }
  | { type: 'setStock'; resource: string; count: number }
  /** sets how many copies of an item the day draws from the town's stock (a day action: see onDay) */
  | { type: 'draw'; itemId: string; count: number }
  /** an action made while looking at a later day's watch (see onDay below) */
  | { type: 'onDay'; day: number; action: Action }
  /** several changes as one (e.g. a status passed from one citizen to another) */
  | { type: 'batch'; actions: Action[] }
  /** plans a building / level from a later day on (null: not planned) */
  | { type: 'build'; key: string; day: number | null }
  /** plans de veille of the town (handled by fileReducer) */
  | { type: 'planNew'; copy: boolean; name: string }
  | { type: 'planSwitch'; index: number }
  | { type: 'planRename'; index: number; name: string }
  | { type: 'planDelete'; index: number }
  | { type: 'loadFile'; file: TownFile }
  // scenarios: other versions of a day's watch. `firstName` names the current watch if the day had none yet.
  | { type: 'scenarioNew'; day: number; copy: boolean; name: string; firstName: string }
  | { type: 'scenarioSwitch'; day: number; index: number }
  | { type: 'scenarioRename'; day: number; index: number; name: string; firstName: string }
  | { type: 'scenarioDelete'; day: number; index: number }
  /** attack / town defense of a day; null clears a later day's value (back to the suggestion / inherited) */
  | { type: 'dayTown'; day: number; patch: { [K in keyof DayTown]?: number | null } };

/**
 * Actions that change a day's watch or stock (tonight included): they are played on the day's view (planForDay:
 * `bank` = the day's stock) and written back.
 */
const DAY_ACTIONS = new Set<Action['type']>(['addWatcher', 'removeWatcher', 'moveItem', 'autoFill', 'dealOut', 'clearWatch', 'draw']);

function onDay(plan: Plan, day: number, a: Action): Plan {
  if (plan.view) return reducer(plan, a); // already a day's view (e.g. a drop preview)
  if (a.type === 'onDay') return plan;
  if (a.type === 'batch') return a.actions.reduce((p, x) => onDay(p, day, x), plan);
  if (DAY_ACTIONS.has(a.type)) {
    const v = planForDay(plan, day);
    const next = reducer(v, a);
    if (next === v) return plan;
    return writeDay(plan, v.view!.day, next.watch, next.view!.draw);
  }
  if (day <= plan.town.day) return reducer(plan, a);
  // statuses of a later day are projected from tonight's; only survival statuses (drunk, guard dog…) are planned
  if (a.type === 'addStatus' || a.type === 'removeStatus') return planStatus(plan, day, a);
  return reducer(plan, a); // bank, stock, citizens: shared by every day
}

/**
 * Gives a heavy item to a watcher of a day's view who has no heavy slot left, making room first (heavyRoom): their
 * heavy item goes to another watcher, or the day's least useful one goes back to the stock. null if it cannot work.
 * An item taken from another watcher goes back to the day's stock first, so that watcher's slot is free too.
 */
export function giveHeavy(view: Plan, itemId: string, from: Where, citizenId: string): Action | null {
  const it = ITEMS.get(itemId);
  if (!it) return null;
  const moves = heavyRoom(view, citizenId, it, from.kind === 'watcher' ? { citizenId: from.citizenId, itemId } : undefined);
  if (!moves) return null;
  const to: Where = { kind: 'watcher', citizenId };
  const make = moves.map((m): Action => ({
    type: 'moveItem', itemId: m.itemId, from: { kind: 'watcher', citizenId: m.from }, to: m.to ? { kind: 'watcher', citizenId: m.to } : { kind: 'bank' },
  }));
  const actions: Action[] = from.kind === 'watcher'
    ? [{ type: 'moveItem', itemId, from, to: { kind: 'bank' } }, ...make, { type: 'moveItem', itemId, from: { kind: 'bank' }, to }]
    : [...make, { type: 'moveItem', itemId, from, to }];
  return { type: 'batch', actions };
}

/** Passes a status from one citizen to another. */
export const transferStatus = (from: string, to: string, status: string): Action => ({
  type: 'batch', actions: [{ type: 'removeStatus', citizenId: from, status }, { type: 'addStatus', citizenId: to, status }],
});

/**
 * Gives or takes away a status on a later day (dayStatus): a survival status or a state (PLAN_STATUSES) is given that
 * day; any status the day has (planned or projected: the hangover after a drunk night…) can be taken away ("-" + id).
 */
function planStatus(plan: Plan, day: number, a: Extract<Action, { type: 'addStatus' | 'removeStatus' }>): Plan {
  const c = plan.citizens.find((x) => x.id === a.citizenId);
  if (!c) return plan;
  const cur = plan.dayStatus?.[day]?.[a.citizenId] ?? [];
  const has = (p: Plan) => projectCitizen(p, c, day).statuses.includes(a.status);
  const write = (list: string[]) => withDayStatus(plan, day, a.citizenId, list);
  if (a.type === 'removeStatus') {
    if (!cur.includes(a.status) && !has(plan)) return plan;
    const next = cur.filter((s) => s !== a.status);
    // still there without what was planned (projected from the day before): taken away that day
    return has(write(next)) ? write([...next.filter((s) => s !== `-${a.status}`), `-${a.status}`]) : write(next);
  }
  // given back after being taken away that day
  if (cur.includes(`-${a.status}`)) {
    const back = write(cur.filter((s) => s !== `-${a.status}`));
    if (has(back)) return back;
    plan = back;
  }
  // the Bassin's bath only on a day the pool is open
  const plannable = PLAN_STATUSES.includes(a.status) || (a.status === BATH && !!townForDay(plan, day).pool);
  if (!plannable || statusRefusal(projectCitizen(plan, c, day).statuses, a.status, c.profession)) return plan;
  const now = plan.dayStatus?.[day]?.[a.citizenId] ?? [];
  // a status that cannot coexist with the new one goes (the hangover replaces drunk, the doped dog the other one)
  return withDayStatus(plan, day, a.citizenId, addStatus(now, a.status) ?? now);
}

function withDayStatus(plan: Plan, day: number, citizenId: string, next: string[]): Plan {
  const forDay = { ...plan.dayStatus?.[day], [citizenId]: next };
  if (!next.length) delete forDay[citizenId];
  const dayStatus: Record<string, Record<string, string[]>> = { ...plan.dayStatus, [day]: forDay };
  if (!Object.keys(forDay).length) delete dayStatus[day];
  return { ...plan, dayStatus };
}

/** The watch of a day: tonight's, or a later one from the season plan (within the day's stock). */
const dayWatchOf = (plan: Plan, day: number) => planForDay(plan, day).watch;

/** Sets what a day draws (older plans get their draws written out first). */
function setDraw(plan: Plan, day: number, draw: Record<string, number>): Plan {
  const all = { ...(plan.draw ?? implicitDraws(plan)) };
  const clean = Object.fromEntries(Object.entries(draw).filter(([, n]) => n > 0));
  if (Object.keys(clean).length) all[day] = clean; else delete all[day];
  return { ...plan, draw: all };
}

/**
 * Sets the watch of a day: tonight's watch, or for a later day who watches (plan.season) and their items; and,
 * if given, what the day draws.
 */
function writeDay(plan: Plan, day: number, watch: Watcher[], draw?: Record<string, number>): Plan {
  const d = Math.max(day, plan.town.day);
  let out: Plan;
  if (d === plan.town.day) out = { ...plan, watch: fitWatch(watch, plan) };
  else {
    const on = new Set(watch.map((w) => w.citizenId));
    const season = { ...plan.season };
    for (const c of plan.citizens) {
      const days = new Set(season[c.id] ?? []);
      if (on.has(c.id) === days.has(d)) continue;
      if (on.has(c.id)) days.add(d); else days.delete(d);
      season[c.id] = [...days].sort((x, y) => x - y);
    }
    const dayWatch: Record<string, Watcher[]> = { ...plan.dayWatch, [d]: watch };
    if (!watch.length) delete dayWatch[d];
    out = { ...plan, season, dayWatch };
  }
  return draw ? setDraw(out, d, draw) : out;
}

/** The day draws the items its watchers carry beyond its stock, as far as the town can spare them. */
function cover(plan: Plan, day: number): Plan {
  const v = planForDay(plan, day);
  const draw = { ...v.view!.draw };
  let more = false;
  for (const [id, n] of Object.entries(carriedOf(rawWatch(plan, v.view!.day), plan.citizens))) {
    const add = Math.min(n - (v.bank[id] ?? 0), v.view!.reserve[id] ?? 0);
    if (add > 0) { draw[id] = (draw[id] ?? 0) + add; more = true; }
  }
  return more ? setDraw(plan, v.view!.day, draw) : plan;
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
      return save(cover(writeDay(plan, a.day, set.list[set.active].watch), a.day), set);
    }
    case 'scenarioSwitch': {
      if (!set.list[a.index] || a.index === set.active) return plan;
      set.active = a.index;
      return save(cover(writeDay(plan, a.day, set.list[a.index].watch), a.day), set);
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
        p = cover(writeDay(plan, a.day, set.list[set.active].watch), a.day);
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

/** The watchers give back the copies of an item they took from the bank beyond `keep`, the last ones first. */
function takeBack(watch: Watcher[], id: string, keep: number, citizens: Citizen[]): Watcher[] {
  let over = (carriedOf(watch, citizens)[id] ?? 0) - keep;
  if (over <= 0) return watch;
  return [...watch].reverse().map((w) => {
    const own = ownItems(citizens.find((c) => c.id === w.citizenId))[id] ?? 0; // what they brought stays
    const take = Math.min(Math.max(0, (w.items[id] ?? 0) - own), over);
    over -= take;
    return take ? { ...w, items: addItems(w.items, id, -take) } : w;
  }).reverse();
}

/**
 * On a day's view: the day draws `n` more (or fewer) copies of an item. The day's stock follows (within what the
 * town holds), and so does the reserve; watchers give back what the stock no longer has.
 */
function drawMore(v: Plan, id: string, n: number): Plan {
  const info = v.view!;
  const draw = addItems(info.draw, id, n);
  const have = info.city[id] ?? 0;
  const k = Math.min(draw[id] ?? 0, have);
  const bank = { ...v.bank, [id]: k };
  if (!k) delete bank[id];
  const reserve = addItems(info.reserve, id, -((k) - (v.bank[id] ?? 0)));
  return { ...v, bank, watch: takeBack(v.watch, id, k, v.citizens), view: { ...info, draw, reserve } };
}

export function reducer(plan: Plan, a: Action): Plan {
  // a day action on the plan itself: tonight's watch, played on tonight's view
  if (DAY_ACTIONS.has(a.type) && !plan.view) return onDay(plan, plan.town.day, a);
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
      // a guardian comes with their own shield
      const w: Watcher = { citizenId: a.citizenId, items: ownItems(plan.citizens.find((c) => c.id === a.citizenId)) };
      const watch = [...plan.watch];
      const i = a.before ? watch.findIndex((x) => x.citizenId === a.before) : -1;
      watch.splice(i < 0 ? watch.length : i, 0, w);
      return { ...plan, watch };
    }
    case 'removeWatcher':
      return { ...plan, watch: plan.watch.filter((w) => w.citizenId !== a.citizenId) };
    case 'moveItem': {
      // on a day's view: bank = the day's stock, city = the town's spare copies (drawing one adds it to the day)
      const n = a.count ?? 1;
      const id = a.itemId;
      const { from, to } = a;
      if (from.kind === to.kind && (from.kind !== 'watcher' || to.kind !== 'watcher' || from.citizenId === to.citizenId)) return plan;
      // a personal item (guardian's shield): never in the bank; only its owner carries it, taken off it stays home
      if (!bankable(id)) {
        if (from.kind === 'watcher') {
          if ((plan.watch.find((w) => w.citizenId === from.citizenId)?.items[id] ?? 0) < n || to.kind === 'watcher') return plan;
          return { ...plan, watch: plan.watch.map((w) => (w.citizenId === from.citizenId ? { ...w, items: addItems(w.items, id, -n) } : w)) };
        }
        if (to.kind !== 'watcher') return plan;
        const w = plan.watch.find((x) => x.citizenId === to.citizenId);
        if (!w || personalRefusal(plan.citizens.find((c) => c.id === to.citizenId), w.items, id)) return plan;
        return { ...plan, watch: plan.watch.map((x) => (x === w ? { ...x, items: addItems(x.items, id, 1) } : x)) };
      }
      const spare = plan.view?.reserve[id] ?? 0;
      let p = plan;
      if (from.kind === 'watcher') {
        const has = p.watch.find((w) => w.citizenId === from.citizenId)?.items[id] ?? 0;
        if (has < n) return plan;
        p = { ...p, watch: p.watch.map((w) => (w.citizenId === from.citizenId ? { ...w, items: addItems(w.items, id, -n) } : w)) };
      } else if (from.kind === 'bank') {
        const left = bankLeft(p)[id] ?? 0;
        // not in the day's stock: given to a watcher, it is drawn from the town if the town can spare it
        if (left < n) {
          if (to.kind !== 'watcher' || left + spare < n) return plan;
          p = drawMore(p, id, n - left);
        }
      } else {
        if (spare < n) return plan;
        p = drawMore(p, id, n);
      }
      if (to.kind === 'watcher') {
        if (!p.watch.some((w) => w.citizenId === to.citizenId)) return plan;
        p = { ...p, watch: p.watch.map((w) => (w.citizenId === to.citizenId ? { ...w, items: addItems(w.items, id, n) } : w)) };
      } else if (to.kind === 'city') {
        p = drawMore(p, id, -n); // back to the town: no longer drawn that day
      }
      return p;
    }
    case 'draw': {
      const info = plan.view;
      if (!info) return plan;
      const cur = info.draw[a.itemId] ?? 0;
      const count = bankable(a.itemId) ? Math.max(0, Math.floor(a.count) || 0) : 0;
      // more only as far as the town can spare; fewer always (watchers give back what is no longer drawn)
      const next = count > cur ? Math.min(count, (plan.bank[a.itemId] ?? 0) + (info.reserve[a.itemId] ?? 0)) : count;
      if (next <= cur && count > cur) return plan;
      return next === cur ? plan : drawMore(plan, a.itemId, next - cur);
    }
    case 'addStatus': {
      const citizens = plan.citizens.map((c) => {
        if (c.id !== a.citizenId || (tamerOnly(a.status) && c.profession !== 'tamer')) return c;
        const next = addStatus(c.statuses, a.status);
        return next ? { ...c, statuses: next } : c;
      });
      return { ...plan, citizens };
    }
    case 'removeStatus':
      return { ...plan, citizens: plan.citizens.map((c) => (c.id === a.citizenId ? { ...c, statuses: c.statuses.filter((s) => s !== a.status) } : c)) };
    case 'setBank': {
      if (!bankable(a.itemId)) return plan;
      // the town's stock: each day's view fits its draw and watch in it (a day drawing more turns red)
      const bank = { ...plan.bank, [a.itemId]: Math.max(0, Math.floor(a.count) || 0) };
      if (!bank[a.itemId]) delete bank[a.itemId];
      return { ...plan, bank };
    }
    case 'dealOut':
      return plan.view ? { ...plan, watch: dealOut(plan) } : plan;
    case 'autoFill': {
      // the day's stock first, then what the town can spare (drawn for the day)
      const pool = { ...plan.bank };
      for (const [id, r] of Object.entries(plan.view?.reserve ?? {})) pool[id] = (pool[id] ?? 0) + r;
      const watch = autoFill({ ...plan, bank: pool });
      let p: Plan = { ...plan, watch: [] };
      for (const [id, n] of Object.entries(carriedOf(watch, plan.citizens))) if (n > (p.bank[id] ?? 0)) p = drawMore(p, id, n - (p.bank[id] ?? 0));
      return { ...p, watch };
    }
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
    case 'currentDay':
      return { ...plan, currentDay: Math.max(plan.town.day, Math.floor(a.day) || plan.town.day) };
    case 'planNew':
    case 'planSwitch':
    case 'planRename':
    case 'planDelete':
    case 'loadFile':
      return plan; // see fileReducer
  }
}

// ---------- several plans de veille per town ----------
const OWN_KEYS = ['watch', 'season', 'dayWatch', 'scenarios', 'dayStatus', 'builds', 'draw'] as const;

/**
 * Goule is a fact about the citizen, not a plan's choice: it is kept with the town (the base), so setting or unsetting
 * it in any plan does it for every plan, and it stays on later days. Inside a plan it is an ordinary status.
 */
const SHARED_STATUS = 'ghoul';
const ownStatuses = (list: string[]) => list.filter((s) => s !== SHARED_STATUS);
const withShared = (list: string[], on: boolean) => (on ? [...ownStatuses(list), SHARED_STATUS] : ownStatuses(list));

/** The plan's own part: its watches, items, scenarios, planned statuses and buildings, tonight's statuses. */
export function ownOf(p: Plan): OwnPart {
  return {
    watch: p.watch, season: p.season, dayWatch: p.dayWatch ?? {}, scenarios: p.scenarios ?? {}, dayStatus: p.dayStatus ?? {},
    builds: p.builds ?? {}, ...(p.draw ? { draw: p.draw } : {}), statuses: Object.fromEntries(p.citizens.map((c) => [c.id, ownStatuses(c.statuses)])),
  };
}

/** The shared part: the plan without its own choices (citizens keep their default statuses, and Goule as in the plan). */
function baseOf(p: Plan, defaults?: Plan['citizens']): Plan {
  const prev = new Map((defaults ?? []).map((c) => [c.id, c.statuses]));
  const base: Plan = {
    ...p, watch: [], season: {},
    citizens: p.citizens.map((c) => ({ ...c, statuses: withShared(prev.get(c.id) ?? c.statuses, c.statuses.includes(SHARED_STATUS)) })),
  };
  for (const k of OWN_KEYS) if (k !== 'watch' && k !== 'season') delete base[k];
  delete base.view;
  return base;
}

/** A plan of the town: the shared base with that plan's own part (unknown citizens dropped, items within the bank). */
export function composePlan(file: TownFile, index = file.active): Plan {
  const { base } = file;
  const own = file.plans[index].own;
  const ids = new Set(base.citizens.map((c) => c.id));
  const citizens = base.citizens.map((c) => ({ ...c, statuses: withShared(own.statuses[c.id] ?? c.statuses, c.statuses.includes(SHARED_STATUS)) }));
  const p: Plan = {
    ...base, citizens, season: Object.fromEntries(Object.entries(own.season).filter(([id]) => ids.has(id))),
    dayWatch: own.dayWatch, scenarios: own.scenarios, dayStatus: own.dayStatus, builds: own.builds, watch: [],
    ...(own.draw ? { draw: own.draw } : {}),
  };
  return { ...p, watch: fitWatch(own.watch, p) };
}

/** A town with one plan. */
export const fileOf = (plan: Plan, name = 'Plan 1'): TownFile => ({ version: 2, base: baseOf(plan), plans: [{ name, own: ownOf(plan) }], active: 0 });

/** An empty plan of the town: no watches, items, planned statuses or buildings; tonight's statuses kept. */
const emptyOwn = (p: Plan): OwnPart => ({ ...ownOf(p), watch: [], season: {}, dayWatch: {}, scenarios: {}, dayStatus: {}, builds: {}, draw: {} });

export function fileReducer(file: TownFile, a: Action): TownFile {
  const plans = file.plans;
  switch (a.type) {
    case 'load':
      return fileOf(a.plan);
    case 'loadFile':
      return a.file;
    case 'planNew': {
      const cur = composePlan(file);
      const own = a.copy ? ownOf(cur) : emptyOwn(cur);
      return { ...file, plans: [...plans, { name: a.name.trim() || `Plan ${plans.length + 1}`, own }], active: plans.length };
    }
    case 'planSwitch':
      return a.index >= 0 && a.index < plans.length ? { ...file, active: a.index } : file;
    case 'planRename':
      if (!plans[a.index]) return file;
      return { ...file, plans: plans.map((p, i) => (i === a.index ? { ...p, name: a.name.trim() || p.name } : p)) };
    case 'planDelete': {
      if (plans.length <= 1 || !plans[a.index]) return file;
      const active = file.active > a.index ? file.active - 1 : Math.min(file.active, plans.length - 2);
      return { ...file, plans: plans.filter((_, i) => i !== a.index), active };
    }
  }
  const cur = composePlan(file);
  const next = reducer(cur, a);
  if (next === cur) return file;
  const base = baseOf(next, file.base.citizens);
  const out = {
    ...file, base,
    plans: plans.map((p, i) => {
      if (i === file.active) return { ...p, own: ownOf(next) };
      // a citizen deleted: taken out of every plan too
      if (a.type === 'deleteCitizen') return { ...p, own: ownOf(reducer(composePlan(file, i), a)) };
      return p;
    }),
  };
  // the Bassin built (or taken away) tonight: today's bath for everyone in town, in every plan
  return !!next.town.pool !== !!cur.town.pool ? bathTonight(out, !!next.town.pool) : out;
}

/**
 * Simple mode: no draws. Tonight takes from the bank exactly what its watchers carry (a plan without draws, see
 * drawFor), so the day's stock is the whole bank and an item taken back from a watcher is free again.
 */
export function undrawn(file: TownFile): TownFile {
  if (!file.plans.some((p) => p.own.draw)) return file;
  return { ...file, plans: file.plans.map((p) => { const { draw: _, ...own } = p.own; return { ...p, own }; }) };
}
const simpleReducer = (file: TownFile, a: Action) => undrawn(fileReducer(file, a));

/**
 * Tonight's bath in the Bassin, as the good smell it gives: to every citizen in town (`on`; not the ones outside), or
 * taken from everyone (the pool is gone). In the town's statuses and in every plan's.
 */
export function bathTonight(file: TownFile, on: boolean): TownFile {
  const inTown = new Set(file.base.citizens.filter((c) => !c.away).map((c) => c.id));
  const bathe = (id: string, list: string[]) =>
    on ? (inTown.has(id) ? addStatus(list, BATH) ?? list : list) : list.filter((s) => s !== BATH);
  return {
    ...file,
    base: { ...file.base, citizens: file.base.citizens.map((c) => ({ ...c, statuses: bathe(c.id, c.statuses) })) },
    plans: file.plans.map((p) => ({
      ...p, own: { ...p.own, statuses: Object.fromEntries(Object.entries(p.own.statuses).map(([id, l]) => [id, bathe(id, l)])) },
    })),
  };
}

// ---------- persistence & sharing ----------
const KEY = 'galawatch.plan.v1';
const FILE_KEY = 'galawatch.town.v2';
/** The simple mode's town in this browser: its own data, apart from the advanced planner's. */
const SIMPLE_FILE_KEY = 'galawatch.simple.v2';
export const storeKey = (mode: Mode) => (mode === 'simple' ? SIMPLE_FILE_KEY : FILE_KEY);

export const emptyTown = (): Town => ({
  name: '', day: 1, type: 'normal', attackMin: 0, attackMax: 0, townDef: 0, roundPath: 0, adjust: -1,
  armory: false, ikea: false, petShop: false, gutters: false, grinder: false, guardroom: false, sprinkler: false,
  gasGun: false, trebuchet: false, valve: false, pool: false,
});

export const emptyPlan = (): Plan => ({ version: 1, town: emptyTown(), citizens: [], watch: [], bank: {}, season: {} });

/** Fills missing fields so older or hand-made plans still load. */
const cleanWatch = (l: Watcher[] | undefined, ids: Set<string>): Watcher[] =>
  (Array.isArray(l) ? l : []).filter((w) => ids.has(w.citizenId)).map((w) => ({
    citizenId: w.citizenId,
    items: Object.fromEntries(Object.entries(w.items ?? {}).filter(([k, v]) => ITEMS.has(k) && Number(v) > 0).map(([k, v]) => [k, Number(v)])),
  }));

/** Older files kept ghouls in a flag: it is now the Goule status. */
const withGhoul = (c: unknown, statuses: string[]) =>
  (c as { ghoul?: unknown }).ghoul === true && !statuses.includes('ghoul') ? [...statuses, 'ghoul'] : statuses;

export function normalize(p: unknown): Plan | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Partial<Plan>;
  if (!Array.isArray(o.citizens)) return null;
  const citizens: Citizen[] = o.citizens.map((c, i) => ({
    id: String(c.id ?? `c${i}`), name: String(c.name ?? '?'), profession: c.profession ?? 'basic',
    pastWatches: Number(c.pastWatches) || 0, baths: Number(c.baths) || 0,
    statuses: withGhoul(c, Array.isArray(c.statuses) ? c.statuses.map(String) : []), strategy: Number.isFinite(c.strategy) ? Number(c.strategy) : -1,
    enduring: Number.isFinite(c.enduring) ? Number(c.enduring) : -1,
    proLegacy: !!c.proLegacy, away: !!c.away,
  }));
  const ids = new Set(citizens.map((c) => c.id));
  const bank: Record<string, number> = {};
  for (const [k, v] of Object.entries(o.bank ?? {})) if (ITEMS.has(k) && bankable(k) && Number(v) > 0) bank[k] = Number(v);
  // watch items the bank can hold (a guardian's shield never is in it)
  const counts = (m: unknown) => Object.fromEntries(Object.entries(m && typeof m === 'object' ? m : {})
    .filter(([k, v]) => ITEMS.has(k) && bankable(k) && Number(v) > 0).map(([k, v]) => [k, Math.floor(Number(v))]));
  const out: Plan = {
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
        .map(([id, l]) => [id, (l as unknown[]).filter((s): s is string => typeof s === 'string'
          && (PLAN_STATUSES.includes(s) || (s.startsWith('-') && STATUSES.has(s.slice(1)))))]))])),
    builds: Object.fromEntries(Object.entries(o.builds ?? {}).filter(([k, d]) => BUILD_STEP.has(k) && Number.isFinite(Number(d))).map(([k, d]) => [k, Number(d)])),
    season: Object.fromEntries(Object.entries(o.season ?? {}).filter(([k]) => ids.has(k))),
    stock: Object.fromEntries(Object.entries(o.stock ?? {}).filter(([k, v]) => RESOURCES.has(k) && Number(v) >= 0).map(([k, v]) => [k, Number(v)])),
    ...(o.game && typeof o.game === 'object' ? {
      game: {
        bank: counts(o.game.bank),
        stock: Object.fromEntries(Object.entries(o.game.stock ?? {}).filter(([k, v]) => RESOURCES.has(k) && Number(v) >= 0).map(([k, v]) => [k, Number(v)])),
        ...(o.game.held && typeof o.game.held === 'object' ? {
          held: Object.fromEntries(Object.entries(o.game.held as Record<string, { ok?: unknown; broken?: unknown }>)
            .filter(([, h]) => h && typeof h === 'object')
            .map(([k, h]) => [k, { ok: Math.max(0, Number(h.ok) || 0), broken: Math.max(0, Number(h.broken) || 0) }])),
        } : {}),
      },
    } : {}),
    ...(o.seasonRange && Number.isFinite(o.seasonRange.from) && Number.isFinite(o.seasonRange.to)
      ? { seasonRange: { from: Number(o.seasonRange.from), to: Number(o.seasonRange.to) } } : {}),
    ...(Number.isFinite(Number(o.currentDay)) && o.currentDay !== undefined && o.currentDay !== null ? { currentDay: Number(o.currentDay) } : {}),
  };
  // older plans had no draws: each day draws what its watchers carry, so the plan stays the same
  out.draw = o.draw && typeof o.draw === 'object'
    ? Object.fromEntries(Object.entries(o.draw).filter(([d]) => Number.isFinite(Number(d))).map(([d, m]) => [d, counts(m)]).filter(([, m]) => Object.keys(m).length))
    : implicitDraws(out);
  return out;
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/**
 * A town file from storage or a link: a v2 file (base + plans, each plan checked against the base), or an older
 * single plan, which becomes a town with one plan.
 */
export function normalizeFile(o: unknown): TownFile | null {
  const f = o as Partial<TownFile> | null;
  if (!f || typeof f !== 'object') return null;
  if (f.version !== 2) { const p = normalize(o); return p ? fileOf(p) : null; }
  const raw = normalize(f.base);
  if (!raw) return null;
  const rawPlans = Array.isArray(f.plans) ? f.plans : [];
  const ownOfRaw = (pv: (typeof rawPlans)[number]) => (pv?.own ?? {}) as Partial<OwnPart>;
  // a ghoul in the base or in any plan (files saved while Goule was kept per plan) is one for the whole town
  const ghoul = (id: string) => raw.citizens.find((c) => c.id === id)!.statuses.includes(SHARED_STATUS)
    || rawPlans.some((pv) => { const l = ownOfRaw(pv).statuses?.[id]; return Array.isArray(l) && l.includes(SHARED_STATUS); });
  raw.citizens = raw.citizens.map((c) => ({ ...c, statuses: withShared(c.statuses, ghoul(c.id)) }));
  const base = baseOf(raw, raw.citizens);
  const plans = rawPlans.flatMap((pv, i) => {
    const own = ownOfRaw(pv);
    const statuses = own.statuses ?? {};
    const p = normalize({ ...base, ...own, citizens: base.citizens.map((c) => ({ ...c, statuses: withShared(Array.isArray(statuses[c.id]) ? statuses[c.id] : c.statuses, c.statuses.includes(SHARED_STATUS)) })) });
    return p ? [{ name: String(pv?.name ?? `Plan ${i + 1}`), own: ownOf(p) }] : [];
  });
  if (!plans.length) return fileOf(base);
  return { version: 2, base, plans, active: Math.min(Math.max(0, Number(f.active) || 0), plans.length - 1) };
}

export async function encodeFile(file: TownFile): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(file));
  return b64url(await pipe(json, new CompressionStream('deflate-raw')));
}

export async function decodeFile(s: string): Promise<TownFile | null> {
  try {
    const bytes = await pipe(unb64url(s), new DecompressionStream('deflate-raw'));
    return normalizeFile(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

/** The town saved in this browser (`key`), else for the default key the older single plan (kept as is, as a backup). */
export function loadLocal(key = FILE_KEY): TownFile | null {
  try {
    const s = localStorage.getItem(key) ?? (key === FILE_KEY ? localStorage.getItem(KEY) : null);
    return s ? normalizeFile(JSON.parse(s)) : null;
  } catch {
    return null;
  }
}

export function saveLocal(file: TownFile, key = FILE_KEY) {
  try { localStorage.setItem(key, JSON.stringify(file)); } catch { /* storage full or disabled */ }
}

/** Shared links: `#p=<compressed town>` opens in the advanced mode, `#s=` in the simple one. */
export const shareHash = (mode: Mode) => (mode === 'simple' ? 's' : 'p');
export const hashMode = (): Mode | null => {
  const m = location.hash.match(/^#([ps])=/);
  return m ? (m[1] === 's' ? 'simple' : 'advanced') : null;
};

/**
 * The town and its plans; `plan` is the active plan as the rest of the app sees it.
 * `init` gives the town to start from, `save` is called with every new state (browser storage, or the account).
 * A shared link of the given mode replaces the town.
 */
export function usePlan(init: () => TownFile, save: (file: TownFile) => void, mode: Mode = 'advanced') {
  const [file, dispatch] = useReducer(mode === 'simple' ? simpleReducer : fileReducer, undefined, () => (mode === 'simple' ? undrawn(init()) : init()));
  const plan = useMemo(() => composePlan(file), [file]);
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => { saveRef.current(file); }, [file]);
  // shared link: #p=<compressed plan> (#s= in simple mode)
  useEffect(() => {
    const m = location.hash.match(new RegExp(`^#${shareHash(mode)}=([A-Za-z0-9_-]+)$`));
    if (!m) return;
    decodeFile(m[1]).then((f) => {
      if (f) dispatch({ type: 'loadFile', file: f });
      history.replaceState(null, '', location.pathname + location.search);
    });
  }, [mode]);
  return [plan, dispatch, file] as const;
}
