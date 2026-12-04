// Night-watch rules, ported from MyHordes:
//   death / wound / terror: src/EventListener/Game/Citizen/CitizenChanceQueryListener.php (getNightWatchDeathChances)
//   watcher defense:        same file (getNightWatchDefenses) + BuildingQueryListener.php (item bonuses)
//   watch total:            src/Service/TownHandler.php (calculate_watch_def) + NightlyHandler.php (scale)
//   nightly resolution:     src/Service/NightlyHandler.php (stage2 watch loop)
// All chances are handled in whole percent.
import { BOOSTS, COUNSEL_ID, GAME, ITEMS, RELOADS, RESOURCES, STATUSES, type CatProp, type ItemProto } from '../data/game';
import type { Citizen, DayView, Plan, Town, UnknownAttack, Watcher } from './types';

export const BASE_DEATH = 8;
export const BASE_DEF = 10;
export const COUNSEL_DEF = 15;

/** A line of a calculation, rendered by the breakdown screen. */
export interface Line {
  /** i18n key */
  k: string;
  /** what the line refers to: status id, item id, building id… */
  ref?: string;
  count?: number;
  value: number;
}

export const isWound = (s: string) => /^wound\d$/.test(s);

/** Buildings that raise the watch defense of some item categories (order matters: bonuses apply one after another). */
export const ITEM_BONUSES: { cat: CatProp; town: keyof Town; building: string; pct: number }[] = [
  { cat: 'nw_trebuchet', town: 'petShop', building: 'small_animfence_#00', pct: 30 },
  { cat: 'nw_shooting', town: 'gutters', building: 'small_sewers_#00', pct: 30 },
  { cat: 'nw_ikea', town: 'ikea', building: 'small_ikea_#00', pct: 30 },
  { cat: 'nw_armory', town: 'grinder', building: 'small_grinder2_#00', pct: 20 },
];

export function watcherCap(town: Town): number {
  if (town.roundPath < 0) return 0;
  return town.roundPath === 0 ? 10 : town.roundPath === 1 ? 20 : 40;
}

export function defenseScale(town: Town): number {
  return town.adjust < 0 ? 1 : [1.1, 1.11, 1.12, 1.13][Math.min(3, town.adjust)];
}

/** Items count on the watch only with the Armory, except profession items. */
export function itemCounts(it: ItemProto, town: Town): boolean {
  return it.essential || town.armory;
}

export function itemBonuses(it: ItemProto, town: Town) {
  return ITEM_BONUSES.filter((b) => town[b.town] && it.cats.includes(b.cat));
}

/** Watch defense of one copy of an item, after building bonuses. */
export function itemDefense(it: ItemProto, town: Town): number {
  if (!itemCounts(it, town) || it.def === 0) return 0;
  let d = it.def;
  for (const b of itemBonuses(it, town)) d = Math.floor(d * (1 + b.pct / 100));
  return d;
}

export function isPro(c: Citizen): boolean {
  return c.proLegacy || c.strategy >= 2;
}

export function fatigue(c: Citizen): { value: number; table: number[]; overflow: boolean } {
  const table = isPro(c) ? GAME.fatigue.pro : GAME.fatigue.normal;
  // PHP reads $watchMap[min(n, count)]: index == count is undefined, i.e. 0 (game bug, reproduced on purpose)
  const idx = Math.min(c.pastWatches, table.length);
  return { value: table[idx] ?? 0, table, overflow: idx >= table.length };
}

export interface WatcherCalc {
  def: number;
  defLines: Line[];
  death: number;
  deathLines: Line[];
  /** chance of a wound / terror, as the game shows it */
  wound: number;
  terror: number;
  /** real odds tonight if zombies get past the walls (wound and terror are drawn together, after death) */
  woundReal: number;
  terrorReal: number;
  heavyCount: number;
  itemCount: number;
  warnings: string[];
}

const pct = (x: number) => Math.round(x * 100) / 100;

export function computeWatcher(c: Citizen, items: Record<string, number>, town: Town): WatcherCalc {
  const warnings: string[] = [];
  // ---- defense
  const defLines: Line[] = [{ k: 'base', value: BASE_DEF }];
  if (c.strategy >= 0) defLines.push({ k: 'strategy', value: 10 });
  for (const s of c.statuses) {
    const st = STATUSES.get(s);
    if (st?.def) defLines.push({ k: 'status', ref: s, value: st.def });
  }
  let heavyCount = 0, itemCount = 0;
  for (const [id, n] of Object.entries(items)) {
    const it = ITEMS.get(id);
    if (!it || n <= 0) continue;
    itemCount += n;
    if (it.heavy) heavyCount += n;
    if (it.def === 0) continue;
    if (!itemCounts(it, town)) { defLines.push({ k: 'itemNoArmory', ref: id, count: n, value: 0 }); continue; }
    defLines.push({ k: 'item', ref: id, count: n, value: itemDefense(it, town) * n });
  }
  const def = defLines.reduce((a, l) => a + l.value, 0);
  if (heavyCount > 1) warnings.push('heavy');
  if (itemCount > carrySlots(c)) warnings.push('slots');

  // ---- death, wound, terror (same order as the PHP code)
  const deathLines: Line[] = [{ k: 'base', value: BASE_DEATH }];
  const fat = fatigue(c);
  if (fat.value) deathLines.push({ k: isPro(c) ? 'fatiguePro' : 'fatigue', count: c.pastWatches, value: fat.value });
  if (fat.overflow && c.pastWatches > 0) warnings.push('fatigueBug');
  const chances = BASE_DEATH + fat.value;
  let death = Math.max(0, Math.min(chances, 100));
  const panda = town.type === 'panda';
  const wr = panda ? 0.3 : 0.2, tr = panda ? 0.2 : 0.1;
  let wound = Math.round(Math.max(0, Math.min(100, chances + (100 - chances) * wr)));
  let terror = Math.round(Math.max(0, Math.min(100, chances + (100 - chances) * tr)));
  if (c.statuses.includes('good_smell')) {
    // game code: min(0, x - 0.25) -> always 0 (probably meant max)
    wound = 0; terror = 0;
  }
  if (c.baths > 0 && death > BASE_DEATH) {
    const after = Math.max(BASE_DEATH, death - c.baths);
    if (after !== death) deathLines.push({ k: 'baths', count: c.baths, value: after - death });
    death = after;
  }
  for (const [id, n] of Object.entries(items)) {
    const it = ITEMS.get(id);
    if (!it || !it.survival || n <= 0) continue;
    const impact = it.stack ? it.survival * n : it.survival;
    deathLines.push({ k: 'itemSurvival', ref: id, count: it.stack ? n : 1, value: -impact });
    death -= impact;
  }
  for (const s of c.statuses) {
    const st = STATUSES.get(s);
    if (st?.death) { deathLines.push({ k: 'status', ref: s, value: st.death }); death += st.death; }
  }
  if (town.gasGun) terror += 10;
  if (town.guardroom) { deathLines.push({ k: 'building', ref: 'small_watchmen_#02', value: -5 }); death -= 5; }
  if (town.roundPath === 3) { deathLines.push({ k: 'building', ref: 'small_round_path_#00', value: -1 }); death -= 1; }
  if (town.sprinkler) { deathLines.push({ k: 'building', ref: 'small_sprinkler_#00', value: 4 }); death += 4; }
  if (panda && death >= 0) { deathLines.push({ k: 'panda', value: death }); death += death; }
  if (c.strategy >= 3) { deathLines.push({ k: 'strategySurvival', value: -2 }); death -= 2; }
  death = pct(death);
  const deathShown = Math.max(0, Math.min(100, death));

  const w = Math.max(0, wound), t = town.trebuchet ? 0 : Math.max(0, terror);
  const sum = Math.max(0, wound) + Math.max(0, terror);
  const alive = 1 - deathShown / 100;
  const pAny = Math.min(1, sum / 100);
  const woundReal = sum > 0 ? Math.round(alive * pAny * (w / sum) * 100) : 0;
  const terrorReal = sum > 0 ? Math.round(alive * pAny * (t / sum) * 100) : 0;

  if (c.away) warnings.push('away');
  if (c.statuses.includes('drunk')) warnings.push('hangover');
  if (c.statuses.includes('drugged')) warnings.push('drugged');
  if (c.statuses.some(isWound)) warnings.push('infection');

  return {
    def, defLines, death: deathShown, deathLines, wound: Math.max(0, Math.min(100, wound)), terror: Math.max(0, Math.min(100, terror)),
    woundReal, terrorReal, heavyCount, itemCount, warnings,
  };
}

export interface WatchTotals {
  cap: number;
  count: number;
  /** raw sum of the watchers' defense (+ counsel), before the Defensive Adjustment */
  raw: number;
  counsel: boolean;
  scale: number;
  /** watch defense as used in the attack */
  total: number;
  /** zombies expected to get past the town defense (worst case) */
  need: number;
  needMin: number;
  coverage: number;
  expectedDeaths: number;
  calcs: Map<string, WatcherCalc>;
}

export function computeWatch(plan: Plan): WatchTotals {
  const { town } = plan;
  const calcs = new Map<string, WatcherCalc>();
  let raw = 0, counsel = false, expectedDeaths = 0;
  const byId = new Map(plan.citizens.map((c) => [c.id, c]));
  for (const w of plan.watch) {
    const c = byId.get(w.citizenId);
    if (!c) continue;
    const calc = computeWatcher(c, w.items, town);
    calcs.set(c.id, calc);
    raw += calc.def;
    expectedDeaths += calc.death / 100;
    if ((w.items[COUNSEL_ID] ?? 0) > 0) counsel = true;
  }
  if (counsel) raw += COUNSEL_DEF * calcs.size;
  raw = Math.max(0, raw);
  const scale = defenseScale(town);
  const total = Math.floor(raw * scale);
  const need = Math.max(0, town.attackMax - fullTownDef(town));
  const needMin = Math.max(0, town.attackMin - fullTownDef(town));
  return {
    cap: watcherCap(town), count: calcs.size, raw, counsel, scale, total, need, needMin,
    coverage: need > 0 ? total / need : 1, expectedDeaths, calcs,
  };
}

/** Items of the stock not handed out yet (on a day's view: the day's stock). */
export function bankLeft(plan: Plan): Record<string, number> {
  const left: Record<string, number> = { ...plan.bank };
  for (const [id, n] of Object.entries(carriedOf(plan.watch, plan.citizens))) left[id] = (left[id] ?? 0) - n;
  return left;
}

/** Statuses that disappear overnight. */
const VOLATILE = new Set(['drunk', 'drugged', 'hungover', 'healed', 'immune', 'good_smell', 'tamer_guard_1', 'tamer_guard_2']);

/** What the citizen looks like tomorrow morning, if nothing bad happens during the attack. */
export function nextDayStatuses(c: Citizen): string[] {
  const out = c.statuses.filter((s) => !VOLATILE.has(s));
  if (c.statuses.includes('drunk')) out.push('hungover');
  if (c.statuses.some(isWound) && !out.includes('infection')) out.push('infection');
  return out;
}

/** Items that will not be there tomorrow (or need work) if zombies get past the walls. */
export function itemOutcome(it: ItemProto, town: Town): 'kept' | ItemProto['fate'] | 'inactive' {
  if (!town.armory) return 'inactive'; // without the Armory no night-watch action runs
  return it.fate === 'intact' ? 'kept' : it.fate;
}

export interface ReloadNeed {
  resource: string;
  /** units needed tomorrow to reload what the watch empties (if zombies get past the walls) */
  need: number;
  stock: number;
  items: { id: string; count: number }[];
  /** reloaded for free (water weapons once the Robinetterie is built) */
  free?: boolean;
}

/** The day's stock state: a day view is read from its own plan and day, a plan from tonight (or `day`). */
function stateOf(plan: Plan, day?: number): DayState {
  const base = plan.view?.base ?? plan;
  return dayStates(base, day ?? plan.view?.day ?? base.town.day).at(-1)!;
}

/** Batteries, water… the day's watch will use up if zombies get in, against what the town holds. */
export function reloadNeeds(plan: Plan, day?: number): ReloadNeed[] {
  const s = stateOf(plan, day);
  const out = new Map<string, ReloadNeed>();
  for (const r of RELOADS) out.set(r.id, { resource: r.id, need: 0, stock: s.stock[r.id] ?? 0, items: [], ...(r.id === WATER && s.town.valve ? { free: true } : {}) });
  if (!s.town.armory) return [...out.values()]; // no night action runs without the Armory
  for (const w of s.watch) for (const [id, n] of Object.entries(w.items)) {
    const uses = ITEMS.get(id)?.reload?.uses;
    if (!uses || n <= 0) continue;
    const r = out.get(uses)!;
    if (!r.free) r.need += n;
    const row = r.items.find((x) => x.id === id);
    if (row) row.count += n; else r.items.push({ id, count: n });
  }
  return [...out.values()];
}

export interface ConsumptionRow {
  id: string;
  /** used = destroyed after the watch, worn = comes back as its worn version, broken = must be repaired */
  fate: 'used' | 'worn' | 'broken';
  /** copies the town holds that day (drawn or not) */
  stock: number;
  /** copies lost (single-use: every copy drawn that day) or broken (carried) if zombies get past the walls */
  tonight: number;
  /** usable copies left tomorrow in that case */
  after: number;
  /** nights the stock lasts if every night uses the same amount (null = not used tonight) */
  nights: number | null;
}

/** Single-use and breakable items: what the day's watch would cost, worst case. */
export function consumption(plan: Plan, day?: number): ConsumptionRow[] {
  const s = stateOf(plan, day);
  const carried = carriedOf(s.watch);
  const ids = new Set([...Object.keys(s.bank), ...Object.keys(s.drawn)]);
  const rows: ConsumptionRow[] = [];
  for (const id of ids) {
    const it = ITEMS.get(id);
    if (!it || (it.fate !== 'used' && it.fate !== 'worn' && it.fate !== 'broken')) continue;
    const stock = s.bank[id] ?? 0;
    // without the Armory no night action runs, so nothing is used up
    const tonight = !s.town.armory ? 0 : spentOnWatch(it) ? s.drawn[id] ?? 0 : carried[id] ?? 0;
    rows.push({ id, fate: it.fate, stock, tonight, after: stock - tonight, nights: tonight > 0 ? Math.floor(stock / tonight) : null });
  }
  return rows.sort((a, b) => b.tonight - a.tonight || a.id.localeCompare(b.id));
}

// ---------- status compatibility ----------
const EXCLUSIVE: string[][] = [['drunk', 'hungover'], ['thirst1', 'thirst2'], ['tamer_guard_1', 'tamer_guard_2'], ['healed', 'wound1', 'wound2', 'wound3', 'wound4', 'wound5', 'wound6']];

/** Adds a status, removing the ones it cannot coexist with. Returns null if the citizen already has it. */
/** Statuses that lower the death chance on the watch: they can be planned on later days. */
// (a ghoul is born, not given: Goule stays with the other statuses)
export const SURVIVAL_STATUSES = [...STATUSES.values()].filter((s) => s.death < 0 && s.id !== 'ghoul').map((s) => s.id);

/** The guard dog (and its doped version): only a tamer has one. */
export const tamerOnly = (s: string) => s === 'tamer_guard_1' || s === 'tamer_guard_2';

/**
 * Why this status cannot be given to a citizen of that profession (null = fine). The game refuses alcohol while
 * drunk or hungover; only a tamer can watch with a guard dog (one at a time: the doped one replaces the other).
 */
export function statusRefusal(list: string[], s: string, profession: string): 'refuse_has' | 'refuse_hungover' | 'refuse_tamer' | null {
  if (tamerOnly(s) && profession !== 'tamer') return 'refuse_tamer';
  if (s === 'drunk' && list.includes('hungover')) return 'refuse_hungover';
  return addStatus(list, s) ? null : 'refuse_has';
}

export function addStatus(list: string[], s: string): string[] | null {
  if (list.includes(s) || (isWound(s) && list.some(isWound))) return null;
  const group = EXCLUSIVE.find((g) => g.includes(s));
  return [...list.filter((x) => !group || !group.includes(x)), s];
}

/** Rucksack slots given by each Eifer level (E1..E4). */
export const ENDURING_SLOTS = [1, 2, 2, 3];
/** What a citizen can carry: their bag (slots) plus their Eifer skill. */
export const carrySlots = (c: Citizen) => c.slots + (ENDURING_SLOTS[c.enduring] ?? 0);

/** Why a watcher cannot take one more of this item (null = fine). */
export function canCarry(items: Record<string, number>, it: ItemProto, slots: number): 'refuse_heavy' | 'refuse_slots' | null {
  if (it.heavy && Object.entries(items).some(([id, n]) => n > 0 && ITEMS.get(id)?.heavy)) return 'refuse_heavy';
  if (Object.values(items).reduce((a, n) => a + n, 0) >= slots) return 'refuse_slots';
  return null;
}

// ---------- auto-fill ----------
/**
 * Picks the watchers and items that cover the worst-case attack with the fewest expected deaths.
 * Greedy: safest citizens first; survival items go to the riskiest watchers, defense items to whoever can carry them.
 */
export function autoFill(plan: Plan): Watcher[] {
  const { town } = plan;
  const cap = watcherCap(town);
  const need = Math.max(0, town.attackMax - fullTownDef(town));
  const pool: Record<string, number> = { ...plan.bank };
  const candidates = plan.citizens
    .filter((c) => !c.away)
    .map((c) => ({ c, calc: computeWatcher(c, {}, town) }))
    .sort((a, b) => a.calc.death - b.calc.death || b.calc.def - a.calc.def);

  const items = GAME.items
    .filter((it) => (pool[it.id] ?? 0) > 0)
    .map((it) => ({ it, d: itemDefense(it, town) }));
  const defItems = items.filter((x) => x.d > 0).sort((a, b) => b.d - a.d);
  const survItems = items.filter((x) => x.it.survival > 0).sort((a, b) => b.it.survival - a.it.survival);

  const watch: Watcher[] = [];
  const total = () => {
    const tmp: Plan = { ...plan, watch };
    return computeWatch(tmp).total;
  };
  const take = (id: string) => { pool[id] = (pool[id] ?? 0) - 1; };
  const slots = new Map(plan.citizens.map((c) => [c.id, carrySlots(c)]));
  const carry = (w: Watcher, it: ItemProto) => canCarry(w.items, it, slots.get(w.citizenId) ?? 4) === null;
  const give = (w: Watcher, it: ItemProto) => { w.items[it.id] = (w.items[it.id] ?? 0) + 1; take(it.id); };

  for (const { c } of candidates) {
    if (need > 0 && total() >= need) break;
    if (watch.length >= cap) break;
    const w: Watcher = { citizenId: c.id, items: ownItems(c) };
    watch.push(w);
    // best defense items this watcher can carry
    for (const { it } of defItems) {
      while ((pool[it.id] ?? 0) > 0 && carry(w, it)) give(w, it);
    }
    if (need === 0) break;
  }
  // survival items: riskiest watchers first
  const risk = () => watch
    .map((w) => ({ w, d: computeWatcher(plan.citizens.find((c) => c.id === w.citizenId)!, w.items, town).death }))
    .sort((a, b) => b.d - a.d);
  for (const { it } of survItems) {
    while ((pool[it.id] ?? 0) > 0) {
      const target = risk().find(({ w, d }) => d > 0 && carry(w, it) && (it.stack || !w.items[it.id]));
      if (!target) break;
      give(target.w, it);
    }
  }
  return watch;
}

// ---------- season projection ----------
export const SEASON_MAX_DAYS = 60;

/** Days shown in the season plan: never before tonight (past watches are an input), at most SEASON_MAX_DAYS. */
export function seasonDays(plan: Plan): number[] {
  const today = plan.town.day;
  const from = Math.max(today, plan.seasonRange?.from ?? today);
  const to = Math.min(from + SEASON_MAX_DAYS - 1, Math.max(from, plan.seasonRange?.to ?? today + 6));
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}
export interface SeasonCell {
  day: number;
  watching: boolean;
  /** death chance if the citizen watches that day */
  death: number;
  pastWatches: number;
  /** items carried that day (watchers only) */
  items: Record<string, number>;
  /** the citizen's statuses that day (projected on later days) */
  statuses: string[];
}

/** Projects each future day: past watches grow with each planned watch; volatile statuses fade. */
/** Walks a citizen from tonight to `last`: each planned watch adds fatigue, statuses move on to the next day. */
function walkCitizen(plan: Plan, c: Citizen, last: number, visit: (day: number, cc: Citizen, watching: boolean) => void) {
  const planned = new Set(plan.season[c.id] ?? []);
  const today = plan.town.day;
  if (plan.watch.some((w) => w.citizenId === c.id)) planned.add(today);
  let past = c.pastWatches;
  let statuses = c.statuses;
  for (let d = today; d <= last; d++) {
    // baths and being outside are only known for tonight
    // later days: projected statuses plus the survival statuses planned that day
    if (d > today) for (const s of plan.dayStatus?.[d]?.[c.id] ?? []) if (!statusRefusal(statuses, s, c.profession)) statuses = addStatus(statuses, s)!;
    const cc: Citizen = d === today ? { ...c } : { ...c, pastWatches: past, statuses, baths: 0, away: false };
    const watching = planned.has(d);
    visit(d, cc, watching);
    if (watching) past++;
    statuses = nextDayStatuses(cc);
  }
}

export function projectSeason(plan: Plan, c: Citizen, days: number[]): SeasonCell[] {
  const cells: SeasonCell[] = [];
  const today = plan.town.day;
  walkCitizen(plan, c, Math.max(...days), (d, cc, watching) => {
    if (!days.includes(d)) return;
    // a watcher's cell counts the items given on that day's watch
    const items = !watching ? {} : rawWatch(plan, d).find((w) => w.citizenId === c.id)?.items ?? {};
    const town = d === today ? plan.town : townForDay(plan, d);
    cells.push({ day: d, watching, death: computeWatcher(cc, items, town).death, pastWatches: cc.pastWatches, items, statuses: cc.statuses });
  });
  return cells;
}

/** A citizen as projected for a later day (fatigue from the planned watches before it, next-day statuses). */
export function projectCitizen(plan: Plan, c: Citizen, day: number): Citizen {
  let out = c;
  walkCitizen(plan, c, day, (d, cc) => { if (d === day) out = cc; });
  return out;
}

/**
 * Items a citizen brings from home for the watch: a guardian's riot shield. It is theirs alone: it never goes in
 * the bank, nobody else can carry it.
 */
const OWN_ITEMS: Record<string, Record<string, number>> = { guardian: { 'shield_#00': 1 } };
export const ownItems = (c: Citizen | undefined): Record<string, number> => ({ ...(c ? OWN_ITEMS[c.profession] : undefined) });
const PERSONAL = new Set(Object.values(OWN_ITEMS).flatMap((m) => Object.keys(m)));
/** Can the bank hold this item? (not a profession's personal item) */
export const bankable = (id: string) => !PERSONAL.has(id);
/** Why this citizen cannot carry one more of a personal item (null = fine, or not a personal item). */
export function personalRefusal(c: Citizen | undefined, items: Record<string, number>, id: string): 'refuse_own' | null {
  if (bankable(id)) return null;
  return (items[id] ?? 0) < (ownItems(c)[id] ?? 0) ? null : 'refuse_own';
}

/**
 * Items carried by a watch, summed per item. With `citizens`: only what they take from the bank (a guardian's own
 * shield is left out).
 */
export function carriedOf(watch: Watcher[], citizens?: Citizen[]): Record<string, number> {
  const byId = citizens && new Map(citizens.map((c) => [c.id, c]));
  const out: Record<string, number> = {};
  for (const w of watch) {
    const own = byId ? ownItems(byId.get(w.citizenId)) : {};
    for (const [id, n] of Object.entries(w.items)) {
      const k = n - (own[id] ?? 0);
      if (k > 0) out[id] = (out[id] ?? 0) + k;
    }
  }
  return out;
}

/** The watch a day asks for (not yet fitted in its stock): tonight's, or who the season plan puts on a later day. */
export const rawWatch = (plan: Plan, day: number): Watcher[] => (day <= plan.town.day ? plan.watch : wantedWatch(plan, day));

/**
 * Draws of a plan that has none yet (older files): each day draws what its watchers carry, so nothing changes.
 * Tonight and every later day with a saved watch.
 */
export function implicitDraws(plan: Plan): Record<string, Record<string, number>> {
  const today = plan.town.day;
  const out: Record<string, Record<string, number>> = {};
  for (const d of [today, ...Object.keys(plan.dayWatch ?? {}).map(Number).filter((d) => d > today)]) {
    const c = carriedOf(rawWatch(plan, d), plan.citizens);
    if (Object.keys(c).length) out[d] = c;
  }
  return out;
}

/** What a day draws from the town's stock: the plan's draws, or (a plan without any) what its watchers carry. */
const drawFor = (plan: Plan, day: number, wanted: Watcher[]) => (plan.draw ? { ...plan.draw[day] } : carriedOf(wanted, plan.citizens));

/**
 * The plan as seen on a day (tonight or later), to share out that day's stock: projected citizens (later days), the
 * watchers planned that day in their saved order, `bank` = the day's stock (what it draws, within what the town
 * holds), the watch fitted in it, and in `view` the town's stock and the copies it can still spare.
 */
export function planForDay(plan: Plan, day: number): Plan {
  if (plan.view) plan = plan.view.base;
  const today = plan.town.day;
  const d = Math.max(day, today);
  const states = dayStates(plan, d, true);
  const i = d - today;
  const s = states[i];
  const view: DayView = { day: d, base: plan, city: s.bank, draw: s.draw, reserve: reserveAt(states, i), over: s.over };
  const citizens = d === today ? plan.citizens : plan.citizens.map((c) => projectCitizen(plan, c, d));
  return { ...plan, town: s.town, citizens, watch: s.watch, bank: s.drawn, stock: s.stock, view };
}

/** Who watches a later day (season plan), in their saved order, with the items saved for that day. */
export function wantedWatch(plan: Plan, day: number): Watcher[] {
  const saved = plan.dayWatch?.[day] ?? [];
  const members = plan.citizens.filter((c) => plan.season[c.id]?.includes(day)).map((c) => c.id);
  const order = (id: string) => { const i = saved.findIndex((w) => w.citizenId === id); return i < 0 ? 1e9 : i; };
  members.sort((a, b) => order(a) - order(b));
  // a watcher not equipped yet that day starts with what they bring from home (a guardian's shield)
  return members.map((id) => saved.find((w) => w.citizenId === id) ?? { citizenId: id, items: ownItems(plan.citizens.find((c) => c.id === id)) });
}

export interface DayState {
  day: number;
  /** the town that day (buildings planned, attack) */
  town: Town;
  /** the town's stock of watch items at the start of the day (the city bank) */
  bank: Record<string, number>;
  /** reload resources, alcohol, drugs, steaks at the start of the day */
  stock: Record<string, number>;
  /** what the plan draws that day from the town's stock */
  draw: Record<string, number>;
  /** the day's stock: what it draws, within what the town holds */
  drawn: Record<string, number>;
  /** what it draws beyond what the town holds (an error to fix) */
  over: Record<string, number>;
  /** the day's watch, within the day's stock */
  watch: Watcher[];
  /** single-use and worn items gone and reload resources spent that night (worst case) */
  used: Record<string, number>;
  /** worn versions the bank gets back that night (burnt torches, bones…), for the watch items among them */
  worn: Record<string, number>;
  /** items wanted on that day's watch that the day's stock does not have */
  short: Record<string, number>;
}

const WATER = 'water_#00';
const STATES = new WeakMap<Plan, DayState[]>();

/**
 * Tonight to `last`, worst case (zombies get past the walls every night, Armory built). Each day draws items from
 * the town's stock; its watchers share them. That night the single-use items drawn are destroyed (the draw is the
 * day's planned use); repairable and reloadable ones go back (repaired, or reloaded: one battery / water ration
 * per emptied weapon carried, none for water weapons once the Robinetterie is built). Alcohol, drugs and steaks:
 * one per drunk / drugged watcher, per doped dog.
 * Computed once per plan (at least the 60 days after tonight); `all` returns every day computed.
 */
export function dayStates(plan: Plan, last: number, all = false): DayState[] {
  if (plan.view) plan = plan.view.base;
  const today = plan.town.day;
  const n = Math.max(today, last) - today + 1;
  let states = STATES.get(plan);
  if (!states || states.length < n) {
    states = computeStates(plan, Math.max(last, today + SEASON_MAX_DAYS - 1, ...seasonDays(plan)));
    STATES.set(plan, states);
  }
  return all ? states : states.slice(0, n);
}

function computeStates(plan: Plan, last: number): DayState[] {
  const today = plan.town.day;
  let bank = { ...plan.bank };
  let stock = { ...plan.stock };
  const out: DayState[] = [];
  for (let d = today; d <= last; d++) {
    const town = d === today ? plan.town : townForDay(plan, d);
    const wanted = rawWatch(plan, d);
    const draw = drawFor(plan, d, wanted);
    const drawn: Record<string, number> = {}, over: Record<string, number> = {};
    for (const [id, k] of Object.entries(draw)) {
      const got = Math.min(k, bank[id] ?? 0);
      if (got > 0) drawn[id] = got;
      if (k > got) over[id] = k - got;
    }
    const watch = fitWatch(wanted, { ...plan, bank: drawn });
    const short: Record<string, number> = {};
    const want = carriedOf(wanted, plan.citizens), got = carriedOf(watch, plan.citizens), all = carriedOf(watch);
    for (const [id, k] of Object.entries(want)) if (k > (got[id] ?? 0)) short[id] = k - (got[id] ?? 0);
    const used: Record<string, number> = {}, worn: Record<string, number> = {};
    // alcohol / drugs: one per watcher who is drunk / drugged that night (tonight's statuses, or the ones
    // planned on a later day: these wear off, so they are always planned)
    for (const b of BOOSTS) {
      const has = (id: string) => {
        const c = plan.citizens.find((x) => x.id === id);
        if (!c) return false;
        if (d === today) return c.statuses.includes(b.status!);
        return !!plan.dayStatus?.[d]?.[id]?.includes(b.status!) && projectCitizen(plan, c, d).statuses.includes(b.status!);
      };
      const k = watch.filter((w) => has(w.citizenId)).length;
      if (k) used[b.id] = k;
    }
    if (town.armory) {
      for (const [id, k] of Object.entries(drawn)) {
        const it = ITEMS.get(id);
        if (!it || !spentOnWatch(it)) continue;
        used[id] = (used[id] ?? 0) + k;
        const back = it.fate === 'worn' ? it.reload?.empty : undefined;
        if (back && ITEMS.has(back)) worn[back] = (worn[back] ?? 0) + k;
      }
      for (const [id, k] of Object.entries(all)) {
        const uses = ITEMS.get(id)?.reload?.uses;
        if (uses && !(uses === WATER && town.valve)) used[uses] = (used[uses] ?? 0) + k;
      }
    }
    out.push({ day: d, town, bank, stock, draw, drawn, over, watch, used, worn, short });
    bank = { ...bank };
    stock = { ...stock };
    for (const [id, k] of Object.entries(used)) {
      if (id in bank) { bank[id] -= k; if (bank[id] <= 0) delete bank[id]; }
      if (RESOURCES.has(id)) stock[id] = Math.max(0, (stock[id] ?? 0) - k);
    }
    for (const [id, k] of Object.entries(worn)) bank[id] = (bank[id] ?? 0) + k;
  }
  return out;
}

/**
 * Copies of each item the town can still give on the day `states[i]` without leaving any day short: what it holds
 * beyond that day's draw; for a single-use item (destroyed that night) also beyond every later day's draw.
 */
export function reserveAt(states: DayState[], i: number): Record<string, number> {
  const s = states[i];
  const out: Record<string, number> = {};
  for (const [id, have] of Object.entries(s.bank)) {
    let r = have - (s.draw[id] ?? 0);
    const it = ITEMS.get(id);
    if (s.town.armory && it && spentOnWatch(it)) {
      for (let k = i + 1; k < states.length && r > 0; k++) r = Math.min(r, (states[k].bank[id] ?? 0) - (states[k].draw[id] ?? 0));
    }
    if (r > 0) out[id] = r;
  }
  return out;
}

/** Drawn for a night, it is gone the next day: single-use items, and worn ones (they come back as another item). */
export const spentOnWatch = (it: ItemProto) => it.fate === 'used' || it.fate === 'worn';

/** Key of how an item behaves on the watch: items with the same key (cat, rat…) are interchangeable. */
export function watchKey(it: ItemProto): string {
  return JSON.stringify([it.def, it.survival, it.heavy, it.stack, it.essential, it.fate, it.reload?.uses ?? '', [...it.cats].sort()]);
}

/**
 * Range of the attack the game draws for a day (normal attack setting), from
 * PrepareZombieAttackEstimationAction: min = r·((d−1)·0.75+2.5)³, max = r·(d·0.75+3.5)³.
 */
export function attackRange(day: number): { min: number; max: number } {
  const ratioMin = day <= 3 ? 0.75 : 1.1;
  const ratioMax = day <= 3 ? (day <= 1 ? 0.5 : 0.75) : 1.1;
  return {
    min: Math.round(ratioMin * Math.pow(Math.max(1, day - 1) * 0.75 + 2.5, 3)),
    max: Math.round(ratioMax * Math.pow(day * 0.75 + 3.5, 3)),
  };
}

/**
 * Where the attack falls in the game's range [min, max]: it is drawn at random, and drawn again once if the first
 * draw is above the middle (PrepareZombieAttackEstimationAction). Density 1.5 below the middle, 0.5 above, so the
 * mean is at 3/8 of the range and the median at 1/3.
 */
export const ATTACK_MEAN = 0.375;
export const ATTACK_MEDIAN = 1 / 3;

export const DEFAULT_UNKNOWN_ATTACK: UnknownAttack = { mode: 'max', meanMargin: 20, medianMargin: 20 };

/** The attack used for a later day nobody typed: the game's maximum, or its mean / median ± the town's margin. */
export function unknownAttack(town: Town, day: number): { min: number; max: number } {
  const r = attackRange(day);
  const u = { ...DEFAULT_UNKNOWN_ATTACK, ...town.unknownAttack };
  if (u.mode !== 'mean' && u.mode !== 'median') return r;
  const v = r.min + (u.mode === 'mean' ? ATTACK_MEAN : ATTACK_MEDIAN) * (r.max - r.min);
  const m = Math.max(0, Number(u.mode === 'mean' ? u.meanMargin : u.medianMargin) || 0) / 100;
  return { min: Math.round(v * (1 - m)), max: Math.round(v * (1 + m)) };
}

/** A building, or a level of one, that changes the watch; can be planned on a later day. */
export interface BuildStep {
  key: string;
  field: 'roundPath' | 'adjust' | 'armory' | 'ikea' | 'petShop' | 'gutters' | 'grinder' | 'guardroom' | 'sprinkler' | 'gasGun' | 'trebuchet' | 'valve';
  building: string;
  level?: number;
}
const LEVELS = [0, 1, 2, 3];
export const BUILD_STEPS: BuildStep[] = [
  ...LEVELS.map((level): BuildStep => ({ key: `roundPath:${level}`, field: 'roundPath', building: 'small_round_path_#00', level })),
  ...LEVELS.map((level): BuildStep => ({ key: `adjust:${level}`, field: 'adjust', building: 'item_shield_#00', level })),
  ...([
    ['armory', 'small_armor_#00'], ['ikea', 'small_ikea_#00'], ['petShop', 'small_animfence_#00'], ['gutters', 'small_sewers_#00'],
    ['grinder', 'small_grinder2_#00'], ['guardroom', 'small_watchmen_#02'], ['sprinkler', 'small_sprinkler_#00'],
    ['gasGun', 'small_gazspray_#00'], ['trebuchet', 'small_catapult3_#00'], ['valve', 'small_valve_#00'],
  ] as const).map(([field, building]): BuildStep => ({ key: field, field, building })),
];
export const BUILD_STEP = new Map(BUILD_STEPS.map((s) => [s.key, s]));

/** Is this building / level there in that town? */
export const isBuilt = (town: Town, s: BuildStep) => (s.level === undefined ? !!town[s.field] : (town[s.field] as number) >= s.level);

/** The town with the buildings planned up to that day (buildings are never lost: levels only go up). */
export function applyBuilds(town: Town, builds: Plan['builds'], day: number): Town {
  const out = { ...town };
  for (const [key, d] of Object.entries(builds ?? {})) {
    const s = BUILD_STEP.get(key);
    if (!s || d > day) continue;
    if (s.level === undefined) (out[s.field] as boolean) = true;
    else (out[s.field] as number) = Math.max(out[s.field] as number, s.level);
  }
  return out;
}

/**
 * Town figures of a day. Tonight: the town settings. Later: the attack typed for that day (else the unknown-attack
 * rule of the town) and the last town defense typed on or before it (else tonight's).
 */
export function townForDay(plan: Plan, day: number): Town {
  const today = plan.town.day;
  if (day <= today) return plan.town;
  const o = plan.dayTown?.[day] ?? {};
  const sugg = unknownAttack(plan.town, day);
  const attackMax = o.attackMax ?? Math.max(sugg.max, o.attackMin ?? 0);
  const attackMin = Math.min(o.attackMin ?? sugg.min, attackMax);
  let townDef = plan.town.townDef;
  for (let d = day; d > today; d--) {
    const v = plan.dayTown?.[d]?.townDef;
    if (v !== undefined) { townDef = v; break; }
  }
  return applyBuilds({ ...plan.town, day, attackMin, attackMax, townDef, dump: o.dump ?? 0 }, plan.builds, day);
}

/** Town defense the watch adds to: buildings etc. plus that night's dump. */
export const fullTownDef = (town: Town) => town.townDef + (town.dump ?? 0);

/** Keeps a watch within what exists: known citizens, never more items than the bank holds. */
export function fitWatch(watch: Watcher[], plan: Plan): Watcher[] {
  const byId = new Map(plan.citizens.map((c) => [c.id, c]));
  const left = { ...plan.bank };
  return watch.filter((w) => byId.has(w.citizenId)).map((w) => {
    const own = ownItems(byId.get(w.citizenId));
    const items: Record<string, number> = {};
    for (const [it, n] of Object.entries(w.items)) {
      const o = Math.min(n, own[it] ?? 0); // brought from home
      const k = Math.min(n - o, left[it] ?? 0);
      if (o + k > 0) items[it] = o + k;
      if (k > 0) left[it] -= k;
    }
    return { citizenId: w.citizenId, items };
  });
}
