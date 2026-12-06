// Night-watch rules, ported from MyHordes:
//   death / wound / terror: src/EventListener/Game/Citizen/CitizenChanceQueryListener.php (getNightWatchDeathChances)
//   watcher defense:        same file (getNightWatchDefenses) + BuildingQueryListener.php (item bonuses)
//   watch total:            src/Service/TownHandler.php (calculate_watch_def) + NightlyHandler.php (scale)
//   nightly resolution:     src/Service/NightlyHandler.php (stage2 watch loop)
// All chances are handled in whole percent.
import { BOOSTS, COUNSEL_ID, EMPTIES, GAME, ITEMS, PROFESSIONS, RELOADS, RESOURCES, STATUSES, type CatProp, type ItemProto } from '../data/game';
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
  if (heavyCount > heavySlots(c, items)) warnings.push('heavy');
  if (doubleBags(items)) warnings.push('bags');
  if (usedSlots(items) > carrySlots(c, items)) warnings.push('slots');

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
  /** raw sum of the watchers' defense (+ counsel, + `undealt`), before the Defensive Adjustment */
  raw: number;
  /** defense of the items drawn for the day but not handed out yet (counted in `raw`) */
  undealt: number;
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
  // a day's view (its bank is what the day draws): the items drawn but not handed out yet count as if a watcher
  // carried them, so drawing one raises the watch defense at once. Only with someone on the watch to carry them; the
  // Counsel is left out, its defense depends on who carries it.
  let undealt = 0;
  if (plan.view && calcs.size > 0) {
    for (const [id, n] of Object.entries(bankLeft(plan))) {
      const it = ITEMS.get(id);
      if (it && n > 0 && id !== COUNSEL_ID) undealt += itemDefense(it, town) * n;
    }
  }
  raw += undealt;
  raw = Math.max(0, raw);
  const scale = defenseScale(town);
  const total = Math.floor(raw * scale);
  const need = Math.max(0, town.attackMax - fullTownDef(town));
  const needMin = Math.max(0, town.attackMin - fullTownDef(town));
  return {
    cap: watcherCap(town), count: calcs.size, raw, undealt, counsel, scale, total, need, needMin,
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

/** A reloadable weapon (its loaded version, all charge levels together) on a day. */
export interface WeaponAmmo {
  /** the loaded version reloading gives (full water pistol…) */
  id: string;
  /** its empty version (game id) */
  empty: string;
  /** ready copies the town holds (any charge level) */
  ready: number;
  /** empty copies the town holds */
  emptyCount: number;
  /** empty copies the ammo left cannot reload (they cannot be taken) */
  dry: number;
  /** empty copies the day draws: reloaded, one unit each */
  reloaded: number;
  /** copies carried that night, back empty the next day (worst case) */
  emptied: number;
}

export interface ReloadNeed {
  resource: string;
  /** units the day spends reloading the empty weapons it draws (ready copies are drawn first) */
  need: number;
  stock: number;
  /** weapons reloaded that day */
  items: { id: string; count: number }[];
  /** reloaded for free (water weapons once the Robinetterie is built) */
  free?: boolean;
  /** weapons carried that night, back empty: what reloading them would cost the next day (worst case) */
  emptied: number;
  /** the weapons this resource reloads that the town holds or the day uses */
  weapons: WeaponAmmo[];
}

/** The day's stock state: a day view is read from its own plan and day, a plan from tonight (or `day`). */
function stateOf(plan: Plan, day?: number): DayState {
  const base = plan.view?.base ?? plan;
  return dayStates(base, day ?? plan.view?.day ?? base.town.day).at(-1)!;
}

/** Batteries, water… the day spends reloading the empty weapons it draws, and the weapons it empties. */
export function reloadNeeds(plan: Plan, day?: number): ReloadNeed[] {
  const s = stateOf(plan, day);
  const out = new Map<string, ReloadNeed>();
  for (const r of RELOADS) out.set(r.id, { resource: r.id, need: 0, stock: s.stock[r.id] ?? 0, items: [], emptied: 0, weapons: [], ...(r.id === WATER && s.town.valve ? { free: true } : {}) });
  for (const e of EMPTIES.values()) {
    const r = out.get(e.uses);
    if (!r) continue;
    // every charge level of the weapon: the ready copies of each, what the night empties
    const family = GAME.items.filter((it) => it.fate === 'emptied' && it.reload?.empty === e.id).map((it) => it.id);
    const emptyCount = s.empty[e.weapon] ?? 0, dry = s.dry[e.weapon] ?? 0;
    const ready = family.reduce((n, id) => n + (s.bank[id] ?? 0), 0) - (emptyCount - dry);
    const w: WeaponAmmo = {
      id: e.weapon, empty: e.id, ready, emptyCount, dry, reloaded: s.reloaded[e.weapon] ?? 0,
      emptied: family.reduce((n, id) => n + (s.emptied[id] ?? 0), 0),
    };
    if (!w.reloaded && !w.emptied && !w.ready && !w.emptyCount) continue;
    r.weapons.push(w);
    r.emptied += w.emptied;
    if (w.reloaded) {
      r.items.push({ id: w.id, count: w.reloaded });
      if (!r.free) r.need += w.reloaded;
    }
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
/** A citizen's rucksack before any bag: 4 slots (InventoryHandler::getSize). */
export const BASE_SLOTS = 4;
/** Slots from the Eifer skill: hero skills only apply to a hero profession (a plain citizen keeps the default bag). */
export const eiferSlots = (c: Citizen) => (PROFESSIONS.get(c.profession)?.hero ? ENDURING_SLOTS[c.enduring] ?? 0 : 0);

/**
 * Slots added by the bags among `items`: per kind (bag, belt) the best one, as the game counts them
 * (InventoryHandler::getSize). A citizen can only pick up one of each kind (TransferItemListener).
 */
export function bagSlots(items: Record<string, number>): number {
  const best = new Map<number, number>();
  for (const [id, n] of Object.entries(items)) {
    const bag = n > 0 ? ITEMS.get(id)?.bag : undefined;
    if (bag) best.set(bag.type, Math.max(best.get(bag.type) ?? 0, bag.slots));
  }
  return [...best.values()].reduce((a, n) => a + n, 0);
}

/** What a citizen can carry: 4 slots, their Eifer skill, and the bags among `items` (a bag takes a slot itself). */
export const carrySlots = (c: Citizen, items: Record<string, number> = {}) =>
  BASE_SLOTS + eiferSlots(c) + bagSlots(items);

/** Slots the items take: profession items (the guardian's shield) are free, as essential items in the game. */
export const usedSlots = (items: Record<string, number>) =>
  Object.entries(items).reduce((a, [id, n]) => a + (bankable(id) ? Math.max(0, n) : 0), 0);

/** The guardian's riot shield: raised by default (it counts on the watch); lowered, it frees a heavy slot. */
export const RIOT_SHIELD = 'shield_#00';
/**
 * Heavy items a citizen can carry: one, two with the riot shield lowered (InventoryHandler::getHeavyItemSize: the
 * lowered shield, shield_off, adds a slot; it is worth nothing on the watch and is raised again every night). In the
 * plan, a guardian whose own shield is not among `items` has lowered it.
 */
export const heavySlots = (c: Citizen, items: Record<string, number>) =>
  1 + ((ownItems(c)[RIOT_SHIELD] ?? 0) > 0 && !((items[RIOT_SHIELD] ?? 0) > 0) ? 1 : 0);

/** Kinds of bag held more than once among `items` (impossible in game). */
const doubleBags = (items: Record<string, number>) => {
  const kinds = new Map<number, number>();
  for (const [id, n] of Object.entries(items)) {
    const bag = n > 0 ? ITEMS.get(id)?.bag : undefined;
    if (bag) kinds.set(bag.type, (kinds.get(bag.type) ?? 0) + n);
  }
  return [...kinds.values()].some((n) => n > 1);
};

/** Why a watcher cannot take one more of this item (null = fine). Like the game: a bag only helps once picked up. */
export function canCarry(items: Record<string, number>, it: ItemProto, c: Citizen): 'refuse_heavy' | 'refuse_bag' | 'refuse_slots' | null {
  const heavy = Object.entries(items).reduce((a, [id, n]) => a + (n > 0 && ITEMS.get(id)?.heavy ? n : 0), 0);
  if (it.heavy && heavy >= heavySlots(c, items)) return 'refuse_heavy';
  if (it.bag && Object.entries(items).some(([id, n]) => n > 0 && ITEMS.get(id)?.bag?.type === it.bag!.type)) return 'refuse_bag';
  if (bankable(it.id) && usedSlots(items) >= carrySlots(c, items)) return 'refuse_slots';
  return null;
}

/**
 * Room on a day's watch for what the day draws: each watcher's rucksack (4 + Eifer), plus the bags drawn (one of
 * each kind per watcher, the biggest first); every item drawn takes a slot, bags included. One heavy item per watcher,
 * two for a guardian who lowered the riot shield. `bagsOver`: bags drawn beyond one of each kind (Sac / Grand sac /
 * Caddie, Ceinture) per watcher, which nobody could pick up.
 */
export function drawRoom(watch: Watcher[], citizens: Citizen[], draw: Record<string, number>) {
  const byId = new Map(citizens.map((c) => [c.id, c]));
  const people = watch.map((w) => byId.get(w.citizenId)).filter((c): c is Citizen => !!c);
  let slots = people.reduce((a, c) => a + BASE_SLOTS + eiferSlots(c), 0);
  const bags = new Map<number, number[]>();
  let used = 0, heavy = 0;
  for (const [id, n] of Object.entries(draw)) {
    const it = ITEMS.get(id);
    if (!it || n <= 0) continue;
    used += n;
    if (it.heavy) heavy += n;
    if (it.bag) bags.set(it.bag.type, [...(bags.get(it.bag.type) ?? []), ...Array<number>(n).fill(it.bag.slots)]);
  }
  let bagsOver = 0;
  for (const list of bags.values()) {
    slots += list.sort((a, b) => b - a).slice(0, people.length).reduce((a, n) => a + n, 0);
    bagsOver += Math.max(0, list.length - people.length);
  }
  const heavyMax = watch.reduce((a, w) => { const c = byId.get(w.citizenId); return a + (c ? heavySlots(c, w.items) : 0); }, 0);
  return { used, slots, heavy, heavyMax, bagsOver };
}

/** A move to make room for a heavy item: from a watcher to another one, or back to the day's stock (`to` null). */
export type HeavyMove = { itemId: string; from: string; to: string | null };

/**
 * Makes a heavy slot for `it` on the watcher `citizenId` of a day's view who has none left. Their least useful heavy
 * item goes to another watcher of the day who can carry it; if nobody can, the day's least useful heavy item (theirs
 * or another watcher's) goes back to the day's stock, and if it was another watcher's, theirs takes its place.
 * Least useful: the smallest survival bonus, then the smallest defense. [] when there is room already, null when it
 * cannot work (e.g. the rucksack would still be too full). `without`: an item that leaves a watcher first (the one
 * being moved), so its slot counts as free.
 */
export function heavyRoom(plan: Plan, citizenId: string, it: ItemProto, without?: { citizenId: string; itemId: string }): HeavyMove[] | null {
  const { town } = plan;
  const byId = new Map(plan.citizens.map((c) => [c.id, c]));
  const minus = (items: Record<string, number>, id: string) => ({ ...items, [id]: Math.max(0, (items[id] ?? 0) - 1) });
  const watch = plan.watch.filter((w) => byId.has(w.citizenId))
    .map((w) => ({ id: w.citizenId, c: byId.get(w.citizenId)!, items: w.citizenId === without?.citizenId ? minus(w.items, without.itemId) : { ...w.items } }));
  const target = watch.find((w) => w.id === citizenId);
  if (!target) return null;
  const why = canCarry(target.items, it, target.c);
  if (why !== 'refuse_heavy') return why ? null : [];
  const worse = (a: ItemProto, b: ItemProto) => a.survival - b.survival || itemDefense(a, town) - itemDefense(b, town);
  const heavies = (items: Record<string, number>) => Object.entries(items)
    .filter(([id, n]) => n > 0 && bankable(id) && ITEMS.get(id)?.heavy).map(([id]) => ITEMS.get(id)!).sort(worse);
  const x = heavies(target.items)[0];
  if (!x || canCarry(minus(target.items, x.id), it, target.c)) return null;
  // someone else on the watch that day takes it
  const other = watch.find((w) => w !== target && canCarry(w.items, x, w.c) === null);
  if (other) return [{ itemId: x.id, from: target.id, to: other.id }];
  // nobody can: the day's least useful heavy item goes back to the stock
  let worst = { w: target, it: x };
  for (const w of watch) if (w !== target) for (const h of heavies(w.items)) if (worse(h, worst.it) < 0) worst = { w, it: h };
  if (worst.w === target || canCarry(minus(worst.w.items, worst.it.id), x, worst.w.c)) return [{ itemId: x.id, from: target.id, to: null }];
  return [{ itemId: worst.it.id, from: worst.w.id, to: null }, { itemId: x.id, from: target.id, to: worst.w.id }];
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
  // only what the watchers carry: the items not handed out yet would count otherwise, and stop the fill too early
  const total = () => {
    const tmp: Plan = { ...plan, watch, view: undefined };
    return computeWatch(tmp).total;
  };
  const take = (id: string) => { pool[id] = (pool[id] ?? 0) - 1; };
  const byId = new Map(plan.citizens.map((c) => [c.id, c]));
  const carry = (w: Watcher, it: ItemProto) => canCarry(w.items, it, byId.get(w.citizenId)!) === null;
  const give = (w: Watcher, it: ItemProto) => { w.items[it.id] = (w.items[it.id] ?? 0) + 1; take(it.id); };
  // bags without defense, biggest first (light ones before the Caddie, which takes the heavy slot): taken when the
  // defense items left are more than the watcher has room for
  const bags = items.filter((x) => x.it.bag && x.d <= 0).sort((a, b) => b.it.bag!.slots - a.it.bag!.slots || Number(a.it.heavy) - Number(b.it.heavy));
  const defLeft = () => defItems.reduce((a, { it }) => a + Math.max(0, pool[it.id] ?? 0), 0);

  for (const { c } of candidates) {
    if (need > 0 && total() >= need) break;
    if (watch.length >= cap) break;
    const w: Watcher = { citizenId: c.id, items: ownItems(c) };
    watch.push(w);
    for (const { it } of bags) {
      if ((pool[it.id] ?? 0) > 0 && defLeft() > carrySlots(c, w.items) - usedSlots(w.items) && carry(w, it)) give(w, it);
    }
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

/**
 * Hands out what a day's view drew but nobody carries yet, to that day's watchers, within what each can carry. Light
 * bags first (to whoever has the least room: a bag gives more than it takes), then heavy items before light ones can
 * fill the rucksacks (survival ones to the riskiest watcher, the others by defense to whoever has the most room; a
 * watcher with a free heavy slot but a full rucksack gives back a weaker light item for it), then light survival items
 * (the riskiest first, one each unless they add up), then the rest by defense to whoever has the most room. What fits
 * nowhere stays in the day's stock.
 */
export function dealOut(plan: Plan): Watcher[] {
  const { town } = plan;
  const byId = new Map(plan.citizens.map((c) => [c.id, c]));
  const watch = plan.watch.filter((w) => byId.has(w.citizenId)).map((w) => ({ citizenId: w.citizenId, items: { ...w.items } }));
  const pool: Record<string, number> = {};
  for (const [id, n] of Object.entries(bankLeft({ ...plan, watch }))) if (n > 0 && ITEMS.has(id)) pool[id] = n;
  const its = Object.keys(pool).map((id) => ITEMS.get(id)!);
  const of = (w: Watcher) => byId.get(w.citizenId)!;
  const room = (w: Watcher) => carrySlots(of(w), w.items) - usedSlots(w.items);
  const death = (w: Watcher) => computeWatcher(of(w), w.items, town).death;
  const fits = (w: Watcher, it: ItemProto) => canCarry(w.items, it, of(w)) === null;
  const place = (it: ItemProto, pick: (ws: Watcher[]) => Watcher | undefined, ok: (w: Watcher) => boolean = () => true) => {
    while ((pool[it.id] ?? 0) > 0) {
      const w = pick(watch.filter((x) => ok(x) && fits(x, it)));
      if (!w) return;
      w.items[it.id] = (w.items[it.id] ?? 0) + 1;
      pool[it.id] -= 1;
    }
  };
  const def = (it: ItemProto) => itemDefense(it, town);
  const most = (f: (w: Watcher) => number) => (ws: Watcher[]) => [...ws].sort((a, b) => f(b) - f(a))[0];
  // bags first: they make room for the rest
  for (const it of its.filter((x) => x.bag && !x.heavy).sort((a, b) => b.bag!.slots - a.bag!.slots)) place(it, most((w) => -room(w)));
  // then heavy items, before light ones fill the rucksacks: survival ones to the most exposed, then by defense
  const heavies = its.filter((x) => x.heavy).sort((a, b) => b.survival - a.survival || def(b) - def(a));
  for (const it of heavies) {
    const pick = it.survival > 0 ? most(death) : most(room);
    place(it, pick);
    // a free heavy slot behind a full rucksack: a light item (no bag, no survival) goes back to the pool, to another
    // watcher's free slot later on, or to the stock if it is weaker than the heavy item
    while ((pool[it.id] ?? 0) > 0) {
      const spare = (w: Watcher) => watch.some((x) => x !== w && room(x) > 0);
      const weakest = (w: Watcher) => Object.keys(w.items).map((id) => ITEMS.get(id)!)
        .filter((x) => x && bankable(x.id) && !x.heavy && !x.bag && x.survival <= 0 && w.items[x.id] > 0 && (spare(w) || def(x) < def(it)))
        .sort((a, b) => def(a) - def(b))[0];
      const w = pick(watch.filter((x) => weakest(x) && canCarry(x.items, it, of(x)) === 'refuse_slots'));
      if (!w) break;
      const out = weakest(w)!;
      w.items[out.id] -= 1;
      if (!w.items[out.id]) delete w.items[out.id];
      pool[out.id] = (pool[out.id] ?? 0) + 1;
      if (!its.includes(out)) its.push(out);
      const before = pool[it.id];
      place(it, (ws) => ws.find((x) => x === w));
      if (pool[it.id] === before) break; // cannot happen (a slot was freed), but never loop
    }
  }
  // light survival items to the most exposed, one each unless they stack
  for (const it of its.filter((x) => !x.heavy && x.survival > 0).sort((a, b) => b.survival - a.survival)) {
    place(it, most(death), (w) => it.stack || !w.items[it.id]);
  }
  // the rest by defense, to whoever has the most room
  const rest = its.filter((x) => !x.heavy && !x.bag && x.survival <= 0).sort((a, b) => def(b) - def(a));
  for (const it of rest) place(it, most(room));
  return watch;
}

// ---------- season projection ----------
export const SEASON_MAX_DAYS = 60;

/** The day the town is at: the marker set by the API or by hand, never before the plan's start day. */
export const currentDay = (plan: Plan) => Math.max(plan.town.day, plan.currentDay ?? plan.town.day);

/**
 * Days shown in the season plan: never before the plan's start day (past watches are an input), at most
 * SEASON_MAX_DAYS. Without a period: the start day to a week after the current day.
 */
export function seasonDays(plan: Plan): number[] {
  const today = plan.town.day;
  const from = Math.max(today, plan.seasonRange?.from ?? today);
  const to = Math.min(from + SEASON_MAX_DAYS - 1, Math.max(from, plan.seasonRange?.to ?? currentDay(plan) + 6));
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
  const empty = Object.fromEntries(Object.entries(s.empty).map(([id, k]) => [id, k - (s.reloaded[id] ?? 0) - (s.dry[id] ?? 0)]).filter(([, k]) => (k as number) > 0));
  const view: DayView = { day: d, base: plan, city: s.bank, draw: s.draw, reserve: reserveAt(states, i), over: s.over, empty, dry: s.dry };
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
  /**
   * the town's stock of watch items at the start of the day (the city bank): ready copies, plus for a reloadable
   * weapon the empty copies it can reload (see `empty`)
   */
  bank: Record<string, number>;
  /**
   * reloadable weapon -> empty copies the town holds (drawn once the ready ones are gone, one unit of ammo each);
   * counted in `bank` but for the `dry` ones
   */
  empty: Record<string, number>;
  /** reloadable weapon -> empty copies the ammo left that day cannot reload: they cannot be drawn */
  dry: Record<string, number>;
  /** reloadable weapon -> empty copies the day draws, reloaded with one unit of ammo each (counted in `used`) */
  reloaded: Record<string, number>;
  /** reloadable weapon -> copies carried that night, back empty the next day (worst case, Armory built) */
  emptied: Record<string, number>;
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
 * day's planned use); repairable ones go back (repaired), reloadable weapons carried go back empty. A day draws a
 * weapon's ready copies first, then its empty ones: each of those is reloaded with one battery / water ration (none
 * for water weapons once the Robinetterie is built), and none can be drawn without one. Alcohol, drugs and steaks:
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
    // empty weapons the town holds can be drawn as their loaded version, once its ready copies are gone (an empty
    // version that is a watch item of its own only gives what the day does not draw as itself)
    const empty: Record<string, number> = {};
    for (const e of EMPTIES.values()) {
      const k = e.item ? (bank[e.id] ?? 0) - (draw[e.id] ?? 0) : stock[e.id] ?? 0;
      if (k > 0) empty[e.weapon] = (empty[e.weapon] ?? 0) + k;
    }
    // ammo to reload them, shared by the weapons it fits (water is free with the Robinetterie), given in draw order:
    // an empty copy with no ammo left cannot be taken
    const ammo: Record<string, number> = {};
    for (const r of RELOADS) ammo[r.id] = r.id === WATER && town.valve ? Infinity : stock[r.id] ?? 0;
    const ammoOf = (id: string) => ITEMS.get(id)!.reload!.uses!;
    const drawn: Record<string, number> = {}, over: Record<string, number> = {}, reloaded: Record<string, number> = {};
    for (const [id, k] of Object.entries(draw)) {
      const ready = Math.min(k, bank[id] ?? 0);
      const r = empty[id] ? Math.min(k - ready, empty[id], ammo[ammoOf(id)]) : 0;
      if (r > 0) { reloaded[id] = r; ammo[ammoOf(id)] -= r; }
      const got = ready + r;
      if (got > 0) drawn[id] = got;
      if (k > got) over[id] = k - got;
    }
    // what the town holds that day: ready copies, plus the empty ones reloaded or that the ammo left could reload
    const held = { ...bank }, dry: Record<string, number> = {};
    for (const [id, k] of Object.entries(empty)) {
      const r = reloaded[id] ?? 0;
      const can = Math.min(k - r, ammo[ammoOf(id)]);
      if (r + can > 0) held[id] = (held[id] ?? 0) + r + can;
      if (k - r - can > 0) dry[id] = k - r - can;
    }
    const watch = fitWatch(wanted, { ...plan, bank: drawn });
    const short: Record<string, number> = {};
    const want = carriedOf(wanted, plan.citizens), got = carriedOf(watch, plan.citizens), all = carriedOf(watch);
    for (const [id, k] of Object.entries(want)) if (k > (got[id] ?? 0)) short[id] = k - (got[id] ?? 0);
    const used: Record<string, number> = {}, worn: Record<string, number> = {}, emptied: Record<string, number> = {};
    // empty weapons drawn: one unit of ammo each to reload them (water is free with the Robinetterie)
    for (const [id, k] of Object.entries(reloaded)) {
      const uses = ITEMS.get(id)!.reload!.uses!;
      if (!(uses === WATER && town.valve)) used[uses] = (used[uses] ?? 0) + k;
    }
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
      for (const [id, k] of Object.entries(all)) if (ITEMS.get(id)?.reload?.uses) emptied[id] = k;
    }
    out.push({ day: d, town, bank: held, empty, dry, reloaded, emptied, stock, draw, drawn, over, watch, used, worn, short });
    bank = { ...bank };
    stock = { ...stock };
    // reloaded copies join the ready ones, carried ones come back empty
    const move = (id: string, k: number) => {
      const e = ITEMS.get(id)!.reload!.empty;
      const into = EMPTIES.get(e)?.item ? bank : stock;
      into[e] = (into[e] ?? 0) + k;
      if (into === bank && bank[e] <= 0) delete bank[e];
      bank[id] = (bank[id] ?? 0) - k;
      if (bank[id] <= 0) delete bank[id];
    };
    for (const [id, k] of Object.entries(reloaded)) move(id, -k);
    for (const [id, k] of Object.entries(emptied)) move(id, k);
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
  return JSON.stringify([it.def, it.survival, it.heavy, it.stack, it.essential, it.fate, it.reload?.uses ?? '', [...it.cats].sort(), it.bag?.type ?? 0, it.bag?.slots ?? 0]);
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
