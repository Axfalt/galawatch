// The town as MyHordes reported it at the player's last login (see api/myhordes.mjs snapshotOf), merged into a
// town file. Only what the game exposes is replaced; statuses, past watches, plans… stay as the player typed them.
import { ITEMS, RESOURCES } from './data/game';
import { BUILD_STEPS, bankable, projectCitizen } from './engine/rules';
import type { Citizen, TownFile, TownType } from './engine/types';
import { bathTonight, composePlan, fileOf, normalizeFile } from './state';

/** Empty versions of the reloadable watch items (an empty chainsaw…). */
const EMPTIES = new Set([...ITEMS.values()].filter((it) => it.reload?.uses).map((it) => it.reload!.empty));

export interface LiveTown {
  mapId: number;
  /** the town has the API turned off (`ApiDisabled`) */
  error?: string;
  day: number;
  town: { name: string; type: string; hard: boolean; chaos: boolean; devast: boolean; door: boolean };
  defense: { total: number; watchmen: number; temp: number };
  estimations: { min: number; max: number; maxed: boolean } | null;
  estimationsNext: { min: number; max: number; maxed: boolean } | null;
  bank: { id: string; count: number; broken: boolean }[];
  buildings: { id: string; level: number }[];
  citizens: { id: number; name: string; job: string; out: boolean; hero: boolean }[];
}

/** MyHordes gives the profession icon; GalaWatch keys professions by name (CitizenProfessionDataService). */
const JOB_BY_ICON: Record<string, string> = { shield: 'guardian', dig: 'collec', vest: 'hunter', book: 'survivalist', looser: 'none' };
export const professionOf = (icon: string) => JOB_BY_ICON[icon] ?? icon;

/** The town's citizen id for a MyHordes user. */
export const citizenId = (userId: number) => `u${userId}`;

export const townTypeOf = (t: LiveTown['town']): TownType => (t.hard || t.type === 'panda' ? 'panda' : t.type === 'small' ? 'small' : 'normal');

/**
 * Simple mode, the game a day (or more) further: tonight's watch is over. The citizens go on to that day as the
 * planner projects them (past watches, hangover after a drunk night…) and the next watch starts empty.
 */
function nextNight(file: TownFile, day: number): TownFile {
  const plan = composePlan(file);
  const citizens = plan.citizens.map((c) => ({ ...projectCitizen(plan, c, day), away: c.away }));
  return fileOf({ ...plan, citizens, watch: [], season: {}, dayWatch: {}, scenarios: {}, dayStatus: {}, draw: {} }, file.plans[file.active].name);
}

/**
 * `simple`: a simple-mode town (tonight only): the game's day is always tonight, a later day moves the town on to it
 * (nextNight) instead of being projected from the plan's start day.
 */
export function applyLive(file: TownFile, live: LiveTown, { simple = false } = {}): TownFile {
  if (live.error) return file;
  if (simple && file.base.game && live.day > file.base.town.day) file = nextNight(file, live.day);
  const base = file.base;

  // town: what the game shows tonight. The watch's own defense is taken out: GalaWatch adds the planned watch.
  const town = { ...base.town, name: live.town.name || base.town.name, day: live.day, type: townTypeOf(live.town) };
  if (live.estimations) { town.attackMin = live.estimations.min; town.attackMax = live.estimations.max; }
  town.townDef = Math.max(0, live.defense.total - live.defense.watchmen - live.defense.temp);
  town.dump = live.defense.temp;

  // buildings: levels and the ones that change the watch
  const built = new Map(live.buildings.map((b) => [b.id, b.level]));
  for (const s of BUILD_STEPS) {
    const level = built.get(s.building);
    if (s.level === undefined) (town[s.field] as boolean) = level !== undefined;
    else (town[s.field] as number) = level === undefined ? -1 : level;
  }
  const isBuilt = (key: string) => {
    const s = BUILD_STEPS.find((x) => x.key === key);
    return !!s && (s.level === undefined ? !!town[s.field] : (town[s.field] as number) >= s.level);
  };

  // citizens: the living ones, in the game's order; what the API doesn't know is kept
  const prev = new Map(base.citizens.map((c) => [c.id, c]));
  // the plan starts on an earlier day than the game's (and was synced before: a new town takes everything): its bank,
  // town and statuses are that day's, the days since are projected from them; the game only moves the current day
  // (and who lives in town, under which name and job)
  const earlier = !simple && !!base.game && base.town.day < live.day;
  const citizens: Citizen[] = live.citizens.map((lc) => {
    const id = citizenId(lc.id);
    const old = prev.get(id);
    return {
      pastWatches: 0, baths: 0, statuses: [], strategy: -1, enduring: -1, proLegacy: false,
      ...old,
      id, name: lc.name, profession: professionOf(lc.job), away: earlier ? !!old?.away : lc.out,
    };
  });
  if (earlier) return normalizeFile({ ...file, base: { ...base, citizens, currentDay: live.day } }) ?? file;

  // bank: intact copies of the items that matter for the watch; stock: what reloads / boosts
  const counts: Record<string, number> = {};
  for (const b of live.bank) if (!b.broken) counts[b.id] = (counts[b.id] ?? 0) + b.count;
  // intact and broken copies of the watch items and of their empty versions (what the bank really holds)
  const held: Record<string, { ok: number; broken: number }> = {};
  for (const b of live.bank) {
    if (!ITEMS.has(b.id) && !EMPTIES.has(b.id)) continue;
    const h = (held[b.id] ??= { ok: 0, broken: 0 });
    if (b.broken) h.broken += b.count; else h.ok += b.count;
  }
  const game = {
    held,
    bank: Object.fromEntries(Object.entries(counts).filter(([id, n]) => ITEMS.has(id) && bankable(id) && n > 0)),
    stock: Object.fromEntries([...RESOURCES.values()].map((r) => [r.id, (r.members ?? [{ id: r.id }]).reduce((n, m) => n + (counts[m.id] ?? 0), 0)])),
  };
  // counts set by hand (not what the game said last time) are kept; the others follow the game
  const follow = (cur: Record<string, number>, old: Record<string, number> | undefined, next: Record<string, number>) => {
    if (!old) return { ...cur, ...next, ...Object.fromEntries(Object.keys(cur).filter((id) => !(id in next)).map((id) => [id, 0])) };
    const out = { ...cur };
    for (const id of new Set([...Object.keys(cur), ...Object.keys(old), ...Object.keys(next)])) {
      if ((cur[id] ?? 0) === (old[id] ?? 0)) out[id] = next[id] ?? 0;
    }
    return out;
  };
  const bank = Object.fromEntries(Object.entries(follow(base.bank, base.game?.bank, game.bank)).filter(([, n]) => n > 0));
  const stock = follow(base.stock ?? {}, base.game?.stock, game.stock);

  // figures typed for days that are now tonight or past are replaced by the game's; later days stay
  const dayTown = Object.fromEntries(Object.entries(base.dayTown ?? {}).filter(([d]) => Number(d) > live.day));

  let out: TownFile = {
    ...file,
    base: { ...base, town, citizens, bank, stock, dayTown, game, currentDay: live.day },
    plans: file.plans.map((p) => ({
      ...p,
      own: { ...p.own, builds: Object.fromEntries(Object.entries(p.own.builds).filter(([k]) => !isBuilt(k))) },
    })),
  };
  // the Bassin: a new day (or the pool just built) is a new bath for everyone in town; the good smell can then be
  // taken away from whoever skipped it, and stays so until the next day
  if (town.pool && (!base.town.pool || live.day > base.town.day)) out = bathTonight(out, true);
  else if (!town.pool && base.town.pool) out = bathTonight(out, false);
  return normalizeFile(out) ?? file;
}
