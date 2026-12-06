import { describe, expect, it } from 'vitest';
import { applyLive, type LiveTown } from './live';
import { composePlan, emptyPlan, fileOf, normalizeFile } from './state';
import { heldInBank, projectCitizen } from './engine/rules';
import { ITEMS } from './data/game';
import type { Plan } from './engine/types';

const live = (over: Partial<LiveTown> = {}): LiveTown => ({
  mapId: 9001, day: 7,
  town: { name: 'Gala', type: 'remote', hard: false, chaos: false, devast: false, door: false },
  defense: { total: 500, watchmen: 120, temp: 30 },
  estimations: { min: 400, max: 460, maxed: false },
  estimationsNext: null,
  bank: [
    { id: 'water_#00', count: 12, broken: false },
    { id: 'water_#00', count: 2, broken: true },
    { id: 'pile_#00', count: 3, broken: false },
    { id: 'vodka_#00', count: 2, broken: false },
    { id: 'rhum_#00', count: 1, broken: false },
    { id: 'not_a_watch_item_#00', count: 9, broken: false },
  ],
  buildings: [{ id: 'small_round_path_#00', level: 2 }, { id: 'small_armor_#00', level: 0 }],
  citizens: [
    { id: 42, name: 'Zed', job: 'shield', out: false, hero: true },
    { id: 43, name: 'Ana', job: 'dig', out: true, hero: false },
  ],
  ...over,
});

const start = (): Plan => ({
  ...emptyPlan(),
  citizens: [
    { id: 'u42', name: 'old name', profession: 'basic', pastWatches: 3, baths: 1, statuses: ['wound1'], strategy: 2, enduring: -1, proLegacy: false, away: false },
    { id: 'u99', name: 'dead one', profession: 'basic', pastWatches: 1, baths: 0, statuses: [], strategy: -1, enduring: -1, proLegacy: false, away: false },
  ],
  watch: [{ citizenId: 'u99', items: {} }, { citizenId: 'u42', items: {} }],
  dayTown: { 6: { attackMax: 300 }, 7: { attackMax: 999 }, 9: { attackMax: 800 } },
  builds: { 'roundPath:3': 9, 'roundPath:2': 8, armory: 8 },
});

describe('applyLive', () => {
  const f = applyLive(fileOf(start()), live());
  const p = composePlan(f);

  it('takes the town figures, without the watch already registered in the game', () => {
    expect(p.town).toMatchObject({ name: 'Gala', day: 7, type: 'normal', attackMin: 400, attackMax: 460, townDef: 350, dump: 30 });
    expect(Object.keys(p.dayTown ?? {})).toEqual(['9']);
  });

  it('sets the buildings and drops the planned ones that are built', () => {
    expect(p.town).toMatchObject({ roundPath: 2, armory: true, adjust: -1, ikea: false });
    expect(p.builds).toEqual({ 'roundPath:3': 9 });
  });

  it('follows the living citizens and keeps what the game does not tell', () => {
    expect(p.citizens.map((c) => [c.id, c.name, c.profession, c.away])).toEqual([['u42', 'Zed', 'guardian', false], ['u43', 'Ana', 'collec', true]]);
    expect(p.citizens[0]).toMatchObject({ pastWatches: 3, baths: 1, statuses: ['wound1'], strategy: 2 });
    expect(p.citizens[1]).toMatchObject({ pastWatches: 0, statuses: [], strategy: -1 });
    expect(p.watch.map((w) => w.citizenId)).toEqual(['u42']);
  });

  it('counts intact watch items in the bank and the stock', () => {
    expect(p.bank['not_a_watch_item_#00']).toBeUndefined();
    expect(p.stock).toMatchObject({ 'water_#00': 12, 'pile_#00': 3, alcohol: 3 });
  });

  it('never puts a guardian’s shield in the bank', () => {
    const q = composePlan(applyLive(fileOf(start()), live({ bank: [{ id: 'shield_#00', count: 2, broken: false }, { id: 'coffee_#00', count: 1, broken: false }] })));
    expect(q.bank).toEqual({ 'coffee_#00': 1 });
    expect(q.game?.bank).toEqual({ 'coffee_#00': 1 });
  });

  it('knows small and panda towns', () => {
    expect(composePlan(applyLive(fileOf(start()), live({ town: { ...live().town, type: 'small' } }))).town.type).toBe('small');
    expect(composePlan(applyLive(fileOf(start()), live({ town: { ...live().town, hard: true } }))).town.type).toBe('panda');
  });

  it("keeps what the bank really holds of the watch items: ready, empty and broken", () => {
    const q = composePlan(applyLive(fileOf(start()), live({ bank: [
      { id: 'chainsaw_#00', count: 2, broken: false }, { id: 'chainsaw_#00', count: 1, broken: true },
      { id: 'chainsaw_empty_#00', count: 3, broken: false }, { id: 'chainsaw_empty_#00', count: 1, broken: true },
      { id: 'watergun_empty_#00', count: 4, broken: false }, { id: 'watergun_1_#00', count: 1, broken: false },
      { id: 'not_a_watch_item_#00', count: 9, broken: false },
    ] })));
    const held = q.game!.held!;
    expect(held['not_a_watch_item_#00']).toBeUndefined();
    expect(heldInBank(held, ITEMS.get('chainsaw_#00')!)).toEqual({ ready: 2, empty: 3, broken: 2 });
    // an empty water pistol counts on the item a reload gives (3 charges), not on the 1-charge one
    expect(heldInBank(held, ITEMS.get('watergun_3_#00')!)).toEqual({ ready: 0, empty: 4, broken: 0 });
    expect(heldInBank(held, ITEMS.get('watergun_1_#00')!)).toEqual({ ready: 1, empty: 0, broken: 0 });
    // kept through a save
    expect(composePlan(normalizeFile(JSON.parse(JSON.stringify(fileOf(q))))!).game?.held).toEqual(held);
  });

  it('the Bassin: a new day is a bath for everyone in town, not for those outside', () => {
    const pool = live({ buildings: [...live().buildings, { id: 'small_pool_#00', level: 0 }] });
    const q = composePlan(applyLive(fileOf(start()), pool));
    expect(q.town.pool).toBe(true);
    expect(q.citizens.map((c) => c.statuses.includes('good_smell'))).toEqual([true, false]);
    // taken away by hand: a sync on the same day keeps it so
    const skipped = applyLive(fileOf({ ...q, citizens: q.citizens.map((c) => ({ ...c, statuses: [] })) }), pool);
    expect(composePlan(skipped).citizens[0].statuses).toEqual([]);
    // the game a day further: the plan stays on its day, the next one is projected with its bath
    const next = composePlan(applyLive(skipped, { ...pool, day: 8 }));
    expect(next.citizens[0].statuses).toEqual([]);
    expect(projectCitizen(next, next.citizens[0], 8).statuses).toContain('good_smell');
  });

  it('keeps the attack typed by hand when the game gives no estimate', () => {
    const q = composePlan(applyLive(fileOf({ ...start(), town: { ...start().town, attackMin: 10, attackMax: 20 } }), live({ estimations: null })));
    expect([q.town.attackMin, q.town.attackMax]).toEqual([10, 20]);
  });

  it('leaves the file alone when the town has the API turned off', () => {
    const file = fileOf(start());
    expect(applyLive(file, { ...live(), error: 'ApiDisabled' })).toBe(file);
  });
});

describe('town stock set by hand', () => {
  it('keeps the counts changed by hand at the next sync; the others follow the game', () => {
    let f = applyLive(fileOf(start()), live());
    expect(composePlan(f).game?.stock['pile_#00']).toBe(3);
    // by hand: 5 batteries; water left as the game said
    f = { ...f, base: { ...f.base, stock: { ...f.base.stock, 'pile_#00': 5 } } };
    f = applyLive(f, live({ bank: [{ id: 'water_#00', count: 8, broken: false }, { id: 'pile_#00', count: 1, broken: false }] }));
    const p = composePlan(f);
    expect(p.stock).toMatchObject({ 'pile_#00': 5, 'water_#00': 8, alcohol: 0 });
    expect(p.game?.stock).toMatchObject({ 'pile_#00': 1, 'water_#00': 8 });
  });
  it('watch items too, and an item gone from the game goes from the bank unless set by hand', () => {
    const items = (bank: LiveTown['bank']) => live({ bank });
    let f = applyLive(fileOf(start()), items([{ id: 'coffee_#00', count: 2, broken: false }, { id: 'cutcut_#00', count: 1, broken: false }]));
    f = { ...f, base: { ...f.base, bank: { ...f.base.bank, 'cutcut_#00': 3 } } };
    f = applyLive(f, items([]));
    expect(composePlan(f).bank).toEqual({ 'cutcut_#00': 3 });
  });
});

describe('a plan that starts before the game\'s day', () => {
  // synced on day 7, then the game moves to day 9: day 7's bank and town stay, the days since are projected from them
  const first = applyLive(fileOf(start()), live());
  const before = composePlan(first);
  const f = applyLive(first, live({
    day: 9, estimations: { min: 1, max: 2, maxed: false }, bank: [{ id: 'water_#00', count: 1, broken: false }],
    citizens: [{ id: 42, name: 'Zed II', job: 'dig', out: true, hero: true }],
  }));
  const p = composePlan(f);

  it('only moves the current day', () => {
    expect(p.currentDay).toBe(9);
    expect(p.town).toEqual(before.town);
    expect(p.bank).toEqual(before.bank);
    expect(p.stock).toEqual(before.stock);
    expect(p.dayTown).toEqual(before.dayTown);
  });

  it('follows who lives in town, under which name and job, but not who is out (that is the start day\'s)', () => {
    expect(p.citizens.map((c) => [c.id, c.name, c.profession, c.away])).toEqual([['u42', 'Zed II', 'collec', false]]);
  });

  it('a first sync takes the game\'s day as the current day', () => {
    expect(before.currentDay).toBe(7);
  });
});

describe('a simple-mode town (tonight only)', () => {
  // synced on day 7 with a drunk watcher, then the game moves to day 8
  const night = (): Plan => ({ ...start(), citizens: start().citizens.map((c) => (c.id === 'u42' ? { ...c, statuses: ['drunk'] } : c)) });
  const first = applyLive(fileOf(night()), live(), { simple: true });
  const before = composePlan(first);
  const next = live({
    day: 8, estimations: { min: 500, max: 560, maxed: false },
    bank: [{ id: 'water_#00', count: 1, broken: false }, { id: 'coffee_#00', count: 2, broken: false }],
  });
  const p = composePlan(applyLive(first, next, { simple: true }));

  it('a first sync is the same as in the advanced mode', () => {
    expect(first).toEqual(applyLive(fileOf(night()), live()));
  });

  it('a later day in the game is tonight: the town and bank are the game\'s', () => {
    expect(p.town).toMatchObject({ day: 8, attackMin: 500, attackMax: 560 });
    expect(p.bank).toEqual({ 'coffee_#00': 2 });
    expect(p.stock).toMatchObject({ 'water_#00': 1, alcohol: 0 });
    expect(p.currentDay).toBe(8);
  });

  it('last night\'s watchers move on (one more watch, hangover after drunk) and the watch starts empty', () => {
    expect(before.watch.map((w) => w.citizenId)).toEqual(['u42']);
    const zed = p.citizens.find((c) => c.id === 'u42')!;
    expect(zed.pastWatches).toBe(4);
    expect(zed.statuses).toEqual(projectCitizen(before, before.citizens[0], 8).statuses);
    expect(zed.statuses).toContain('hungover');
    expect(p.watch).toEqual([]);
  });

  it('who is out is the game\'s', () => {
    expect(p.citizens.map((c) => [c.id, c.away])).toEqual([['u42', false], ['u43', true]]);
  });
});
