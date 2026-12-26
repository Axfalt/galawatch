import { describe, expect, it } from 'vitest';
import { ATTACK_MEAN, ATTACK_MEDIAN, SURVIVAL_STATUSES, addStatus, statusRefusal, attackRange, autoFill, consumption, currentDay, dayStates, dealOut, drawRoom, planForDay, projectCitizen, townForDay, reloadNeeds, seasonDays, bankLeft, canCarry, carrySlots, computeWatch, computeWatcher, itemDefense, nextDayStatuses, poolBath, projectSeason, watcherCap } from './rules';
import { ITEMS, RESOURCES } from '../data/game';
import { composePlan, fileOf, fileReducer, giveHeavy, normalizeFile, reducer, transferStatus, undrawn } from '../state';
import type { Citizen, Plan, Town } from './types';

const town = (o: Partial<Town> = {}): Town => ({
  name: 'T', day: 9, type: 'normal', attackMin: 540, attackMax: 590, townDef: 330, roundPath: 1, adjust: -1,
  armory: true, ikea: false, petShop: false, gutters: false, grinder: false, guardroom: false, sprinkler: false,
  gasGun: false, trebuchet: false, ...o,
});
const cit = (o: Partial<Citizen> = {}): Citizen => ({
  id: 'a', name: 'A', profession: 'basic', pastWatches: 0, baths: 0, statuses: [], strategy: -1, enduring: -1, proLegacy: false,
  away: false, ...o,
});
const item = (id: string) => ITEMS.get(id)!;

describe('death chance', () => {
  it('gives the chance of at least one death apart from the average number of deaths', () => {
    const of = (citizens: Citizen[]) => computeWatch({ version: 1, town: town(), citizens, bank: {}, season: {}, watch: citizens.map((c) => ({ citizenId: c.id, items: {} })) });
    const two = of([cit(), cit({ id: 'b', pastWatches: 3 })]); // 8 % and 17 %
    expect(two.expectedDeaths).toBeCloseTo(0.25);
    expect(two.anyDeath).toBeCloseTo(1 - 0.92 * 0.83);
    expect(of([]).anyDeath).toBe(0);
  });
  it('follows the fatigue table', () => {
    expect(computeWatcher(cit(), {}, town()).death).toBe(8);
    expect(computeWatcher(cit({ pastWatches: 3 }), {}, town()).death).toBe(17);
    expect(computeWatcher(cit({ pastWatches: 4 }), {}, town()).death).toBe(28);
    expect(computeWatcher(cit({ pastWatches: 4, strategy: 2 }), {}, town()).death).toBe(23);
  });
  it('reproduces the PHP out-of-range read (fatigue back to 0)', () => {
    const c = computeWatcher(cit({ pastWatches: 10 }), {}, town());
    expect(c.death).toBe(8);
    expect(c.warnings).toContain('fatigueBug');
  });
  it('applies baths only down to the base', () => {
    expect(computeWatcher(cit({ pastWatches: 2, baths: 1 }), {}, town()).death).toBe(11);
    expect(computeWatcher(cit({ pastWatches: 1, baths: 5 }), {}, town()).death).toBe(8);
  });
  it('keeps the death chance past 0 % (wasted survival) and 100 % unclamped in deathRaw', () => {
    const c = computeWatcher(cit(), { 'coffee_#00': 10 }, town());
    expect([c.death, c.deathRaw]).toEqual([0, -2]);
    const d = computeWatcher(cit({ pastWatches: 9, statuses: ['terror'] }), {}, town({ type: 'panda', sprinkler: true }));
    expect(d.death).toBe(100);
    expect(d.deathRaw).toBeGreaterThan(100);
  });
  it('stacks coffee and taser, not the riot shield', () => {
    expect(computeWatcher(cit(), { 'coffee_#00': 3 }, town()).death).toBe(5);
    expect(computeWatcher(cit(), { 'shield_#00': 2 }, town()).death).toBe(3);
  });
  it('the planning example: 3 past watches, drunk, car door', () => {
    expect(computeWatcher(cit({ pastWatches: 3, statuses: ['drunk'] }), { 'car_door_#00': 1 }, town()).death).toBe(12);
  });
  it('buildings and Pandemonium', () => {
    expect(computeWatcher(cit(), {}, town({ guardroom: true, roundPath: 3 })).death).toBe(2);
    expect(computeWatcher(cit(), {}, town({ sprinkler: true, type: 'panda' })).death).toBe(24);
  });
  it('wound and terror come from base + fatigue only', () => {
    const c = computeWatcher(cit({ pastWatches: 1, statuses: ['drunk'] }), {}, town());
    expect(c.wound).toBe(27); // 9 + 91*0.2 = 27.2
    expect(c.terror).toBe(18); // 9 + 91*0.1 = 18.1
    expect(computeWatcher(cit({ statuses: ['good_smell'] }), {}, town()).wound).toBe(0);
  });
});

describe('defense', () => {
  it('needs the Armory except for profession items', () => {
    const t = town({ armory: false });
    expect(itemDefense(item('chainsaw_#00'), t)).toBe(0);
    expect(itemDefense(item('shield_#00'), t)).toBe(15);
  });
  it('applies building bonuses with floor', () => {
    expect(itemDefense(item('bed_#00'), town({ ikea: true }))).toBe(26);
    expect(itemDefense(item('pet_dog_#00'), town({ petShop: true }))).toBe(32);
    expect(itemDefense(item('chainsaw_#00'), town({ grinder: true }))).toBe(36);
  });
  it('sums base, strategy, statuses and items', () => {
    const c = computeWatcher(cit({ strategy: 0, statuses: ['drunk'] }), { 'chainsaw_#00': 1 }, town());
    expect(c.def).toBe(10 + 10 + 15 + 30);
  });
  it('watch total uses counsel and the Defensive Adjustment', () => {
    const plan: Plan = {
      version: 1, town: town({ adjust: 0 }), bank: {}, season: {},
      citizens: [cit({ id: 'a' }), cit({ id: 'b' })],
      watch: [{ citizenId: 'a', items: { 'chkspk_#00': 1 } }, { citizenId: 'b', items: {} }],
    };
    const w = computeWatch(plan);
    expect(w.raw).toBe(10 + 10 + 30);
    expect(w.total).toBe(Math.floor(50 * 1.1));
    expect(w.need).toBe(260);
  });
});

describe('bags and containers', () => {
  const cat = 'angryc_#00';
  it('a bag adds slots once picked up, and takes one itself (InventoryHandler::getSize)', () => {
    expect(carrySlots(cit({}), { 'bag_#00': 1 })).toBe(6);
    expect(carrySlots(cit({}), { 'bagxl_#00': 1 })).toBe(7);
    expect(carrySlots(cit({}), { 'cart_#00': 1 })).toBe(7);
    expect(carrySlots(cit({}), { 'bagxl_#00': 1, 'pocket_belt_#00': 1 })).toBe(9);
    // a Sac supplémentaire: 4 + 2 slots, one for the bag, 5 cats
    expect(canCarry({ 'bag_#00': 1, [cat]: 4 }, item(cat), cit({}))).toBeNull();
    expect(canCarry({ 'bag_#00': 1, [cat]: 5 }, item(cat), cit({}))).toBe('refuse_slots');
    // like the game, a full rucksack cannot pick up a bag either
    expect(canCarry({ [cat]: 4 }, item('bag_#00'), cit({}))).toBe('refuse_slots');
  });
  it('one bag (Sac, Grand sac or Caddie) and one belt per citizen; the Caddie is also bulky', () => {
    expect(canCarry({ 'bag_#00': 1 }, item('cart_#00'), cit({}))).toBe('refuse_bag');
    expect(canCarry({ 'bag_#00': 1 }, item('bagxl_#00'), cit({}))).toBe('refuse_bag');
    expect(canCarry({ 'bag_#00': 1 }, item('pocket_belt_#00'), cit({}))).toBeNull();
    expect(canCarry({ 'pocket_belt_#00': 1 }, item('pocket_belt_#00'), cit({}))).toBe('refuse_bag');
    expect(canCarry({ 'cart_#00': 1 }, item('bed_#00'), cit({}))).toBe('refuse_heavy');
    expect(computeWatcher(cit({}), { 'bag_#00': 1, 'cart_#00': 1 }, town()).warnings).toContain('bags');
  });
  it('a guardian who lowers the riot shield can carry a second heavy item', () => {
    const g = cit({ profession: 'guardian' });
    // shield raised (carried): one heavy item, like everyone
    expect(canCarry({ 'shield_#00': 1, 'bed_#00': 1 }, item('cart_#00'), g)).toBe('refuse_heavy');
    // lowered (not carried on the watch): a second one, not a third
    expect(canCarry({ 'bed_#00': 1 }, item('cart_#00'), g)).toBeNull();
    expect(canCarry({ 'bed_#00': 1, 'cart_#00': 1 }, item('bed_#00'), g)).toBe('refuse_heavy');
    expect(computeWatcher(g, { 'bed_#00': 1, 'cart_#00': 1 }, town()).warnings).not.toContain('heavy');
    expect(computeWatcher(g, { 'shield_#00': 1, 'bed_#00': 1, 'cart_#00': 1 }, town()).warnings).toContain('heavy');
    // nobody else gets it
    expect(canCarry({ 'bed_#00': 1 }, item('cart_#00'), cit({}))).toBe('refuse_heavy');
    // on a day: the guardian's lowered shield adds a heavy slot to the day's room
    const citizens = [g, cit({ id: 'b' })];
    expect(drawRoom([{ citizenId: 'a', items: { 'shield_#00': 1 } }, { citizenId: 'b', items: {} }], citizens, {}).heavyMax).toBe(2);
    expect(drawRoom([{ citizenId: 'a', items: {} }, { citizenId: 'b', items: {} }], citizens, {}).heavyMax).toBe(3);
  });
  it('the guardian\'s own shield takes no slot', () => {
    expect(canCarry({ 'shield_#00': 1, [cat]: 3 }, item(cat), cit({ profession: 'guardian' }))).toBeNull();
  });
  it('room on a day: 4 + Eifer per watcher, the bags drawn (one of each kind per watcher), one heavy item each', () => {
    const watch = [{ citizenId: 'a', items: {} }, { citizenId: 'b', items: {} }];
    const citizens = [cit({ id: 'a' }), cit({ id: 'b', profession: 'collec', enduring: 1 })];
    expect(drawRoom(watch, citizens, {})).toEqual({ used: 0, slots: 10, heavy: 0, heavyMax: 2, bagsOver: 0 });
    // three bags for two watchers: the two biggest count, all three take a slot, one is too many
    expect(drawRoom(watch, citizens, { 'bag_#00': 1, 'bagxl_#00': 1, 'cart_#00': 1 })).toEqual({ used: 3, slots: 16, heavy: 1, heavyMax: 2, bagsOver: 1 });
    // a belt is another kind: two bags and two belts fit two watchers, a third belt does not
    expect(drawRoom(watch, citizens, { 'bag_#00': 2, 'pocket_belt_#00': 2 }).bagsOver).toBe(0);
    expect(drawRoom(watch, citizens, { 'bag_#00': 2, 'pocket_belt_#00': 3 }).bagsOver).toBe(1);
    expect(drawRoom([], citizens, { 'pocket_belt_#00': 1 }).bagsOver).toBe(1);
    expect(drawRoom([], citizens, { [cat]: 1 })).toMatchObject({ used: 1, slots: 0 });
  });
  it('auto-fill hands out a bag when the watcher could not carry every defense item otherwise', () => {
    const plan = {
      version: 1, town: town({ attackMax: 5000, attackMin: 5000 }), citizens: [cit({ id: 'a' })], stock: {},
      bank: { 'bagxl_#00': 1, [cat]: 10 }, watch: [],
    } as unknown as Plan;
    const [w] = autoFill(plan);
    expect(w.items['bagxl_#00']).toBe(1);
    expect(w.items[cat]).toBe(6);
  });
});

describe('a heavy survival item given to a watcher who has no heavy slot left', () => {
  const door = 'car_door_#00'; // heavy, 25 def, -3 % death
  const plan = (watch: Plan['watch']) => ({
    version: 1, town: town({ day: 5 }), citizens: [cit({ id: 'a' }), cit({ id: 'b' })], stock: {},
    bank: { [door]: 1, 'bed_#00': 1, 'chair_#00': 1 }, watch, season: {}, draw: { 5: { [door]: 1, 'bed_#00': 1, 'chair_#00': 1 } },
  } as unknown as Plan);
  const give = (p: Plan) => {
    const a = giveHeavy(planForDay(p, 5), door, { kind: 'bank' }, 'a');
    expect(a).not.toBeNull();
    return Object.fromEntries(planForDay(reducer(p, { type: 'onDay', day: 5, action: a! }), 5).watch.map((w) => [w.citizenId, w.items]));
  };
  it('their heavy item goes to another watcher who has a free heavy slot', () => {
    const after = give(plan([{ citizenId: 'a', items: { 'bed_#00': 1 } }, { citizenId: 'b', items: {} }]));
    expect(after.a).toEqual({ [door]: 1 });
    expect(after.b).toEqual({ 'bed_#00': 1 });
  });
  it('nobody has room: the day\'s least useful heavy item goes back to the stock, theirs takes its place', () => {
    // bed (20 def) on a, chair (15 def) on b: the chair goes back, the bed moves to b
    const after = give(plan([{ citizenId: 'a', items: { 'bed_#00': 1 } }, { citizenId: 'b', items: { 'chair_#00': 1 } }]));
    expect(after.a).toEqual({ [door]: 1 });
    expect(after.b).toEqual({ 'bed_#00': 1 });
  });
  it('their own heavy item is the least useful: it goes back to the stock', () => {
    const after = give(plan([{ citizenId: 'a', items: { 'chair_#00': 1 } }, { citizenId: 'b', items: { 'bed_#00': 1 } }]));
    expect(after.a).toEqual({ [door]: 1 });
    expect(after.b).toEqual({ 'bed_#00': 1 });
  });
  it('on a later day of the plan, from the town\'s spare copies (the plan\'s survival block)', () => {
    const later = {
      ...plan([]), season: { a: [6], b: [6] }, draw: { 6: { 'bed_#00': 1, 'chair_#00': 1 } },
      dayWatch: { 6: [{ citizenId: 'a', items: { 'bed_#00': 1 } }, { citizenId: 'b', items: { 'chair_#00': 1 } }] },
    } as unknown as Plan;
    const a = giveHeavy(planForDay(later, 6), door, { kind: 'bank' }, 'a');
    const after = planForDay(reducer(later, { type: 'onDay', day: 6, action: a! }), 6);
    expect(Object.fromEntries(after.watch.map((w) => [w.citizenId, w.items]))).toEqual({ a: { [door]: 1 }, b: { 'bed_#00': 1 } });
  });
  it('taken from another watcher: that watcher\'s freed slot can take the displaced item', () => {
    const p = plan([{ citizenId: 'a', items: { 'bed_#00': 1 } }, { citizenId: 'b', items: { [door]: 1 } }]);
    const a = giveHeavy(planForDay(p, 5), door, { kind: 'watcher', citizenId: 'b' }, 'a');
    const after = Object.fromEntries(planForDay(reducer(p, { type: 'onDay', day: 5, action: a! }), 5).watch.map((w) => [w.citizenId, w.items]));
    expect(after.a).toEqual({ [door]: 1 });
    expect(after.b).toEqual({ 'bed_#00': 1 });
  });
});

describe('Distribuer: handing out what a day drew and nobody carries', () => {
  const cat = 'angryc_#00';
  const plan = (draw: Record<string, number>, watch: Plan['watch'], citizens = [cit({ id: 'a' }), cit({ id: 'b' })]) => ({
    version: 1, town: town({ day: 5 }), citizens, stock: {}, bank: { ...draw }, watch, season: {}, draw: { 5: draw },
  } as unknown as Plan);
  const items = (p: Plan) => Object.fromEntries(planForDay(p, 5).watch.map((w) => [w.citizenId, w.items]));
  it('spreads the drawn items, a heavy one each, within what each can carry, the rest staying in the stock', () => {
    const p = plan({ 'bed_#00': 1, 'chair_#00': 1, 'door_#00': 1, [cat]: 10 }, [{ citizenId: 'a', items: {} }, { citizenId: 'b', items: {} }]);
    const w = dealOut(planForDay(p, 5));
    const heavy = (x: Record<string, number>) => ['bed_#00', 'chair_#00', 'door_#00'].reduce((a, id) => a + (x[id] ?? 0), 0);
    expect(w.map((x) => heavy(x.items))).toEqual([1, 1]); // one heavy each, the third stays
    expect(w.map((x) => Object.values(x.items).reduce((a, n) => a + n, 0))).toEqual([4, 4]); // full rucksacks
    expect(w.some((x) => x.items['bed_#00'])).toBe(true); // the best heavy items go first (bed 20 > chair, door 15)
  });
  it('a bag first, so its watcher carries more; survival items to the most exposed', () => {
    const p = plan({ 'bag_#00': 1, [cat]: 9, 'car_door_#00': 1 }, [{ citizenId: 'a', items: {} }, { citizenId: 'b', items: {} }],
      [cit({ id: 'a' }), cit({ id: 'b', pastWatches: 5 })]);
    const after = items(reducer(p, { type: 'onDay', day: 5, action: { type: 'dealOut' } }));
    expect(Object.values(after).reduce((a, x) => a + (x['bag_#00'] ?? 0), 0)).toBe(1);
    expect(after.b['car_door_#00']).toBe(1); // b has watched more: the riskier one
    const total = Object.values(after).reduce((a, x) => a + Object.values(x).reduce((u, n) => u + n, 0), 0);
    expect(total).toBe(10); // 4 + 4 + 2 from the bag (the bag takes a slot too): one of the 11 stays in the stock
  });
  it('heavy items before survival items fill the rucksacks', () => {
    const five = Array.from({ length: 5 }, (_, i) => cit({ id: 'c' + i, pastWatches: i }));
    const heavy = { 'bed_#00': 1, 'chair_#00': 1, 'door_#00': 1, 'car_door_#00': 1, 'chair_basic_#00': 1 };
    const p = plan({ ...heavy, 'coffee_#00': 16 }, five.map((c) => ({ citizenId: c.id, items: {} })), five);
    const left = bankLeft(planForDay(reducer(p, { type: 'onDay', day: 5, action: { type: 'dealOut' } }), 5));
    expect(Object.keys(heavy).map((id) => left[id] ?? 0)).toEqual([0, 0, 0, 0, 0]);
    expect(left['coffee_#00']).toBe(1); // 21 items for 20 slots: a coffee stays
  });
  it('a full rucksack with a free heavy slot hands a light item to someone with room', () => {
    const five = Array.from({ length: 5 }, (_, i) => cit({ id: 'c' + i }));
    const heavy = { 'bed_#00': 1, 'chair_#00': 1, 'door_#00': 1, 'car_door_#00': 1, 'chair_basic_#00': 1 };
    const p = plan({ ...heavy, [cat]: 8 }, five.map((c, i) => ({ citizenId: c.id, items: (i === 0 ? { [cat]: 4 } : {}) as Record<string, number> })), five);
    const v = planForDay(reducer(p, { type: 'onDay', day: 5, action: { type: 'dealOut' } }), 5);
    expect(Object.values(bankLeft(v)).every((n) => n === 0)).toBe(true);
    expect(v.watch[0].items[cat]).toBe(3);
  });
  it('keeps what watchers already carry', () => {
    const p = plan({ [cat]: 2 }, [{ citizenId: 'a', items: { [cat]: 1 } }, { citizenId: 'b', items: {} }]);
    const after = items(reducer(p, { type: 'onDay', day: 5, action: { type: 'dealOut' } }));
    expect(after.a[cat] + (after.b[cat] ?? 0)).toBe(2);
    expect(after.b[cat]).toBe(1);
  });
});

describe('Eifer skill', () => {
  it('adds rucksack slots: E1 +1, E2 and E3 +2, E4 +3', () => {
    expect([-1, 0, 1, 2, 3].map((enduring) => carrySlots(cit({ profession: 'collec', enduring })))).toEqual([4, 5, 6, 6, 7]);
  });
  it('does nothing for a plain citizen: no hero skills without a hero job', () => {
    expect(carrySlots(cit({ profession: 'basic', enduring: 3 }))).toBe(4);
  });
  it('lets the citizen carry more on the watch', () => {
    const it = ITEMS.get('angryc_#00')!;
    const full = { 'angryc_#00': 4 };
    expect(canCarry(full, it, cit({}))).toBe('refuse_slots');
    expect(canCarry(full, it, cit({ profession: 'collec', enduring: 0 }))).toBeNull();
    const five = { 'angryc_#00': 5 };
    expect(computeWatcher(cit({}), five, town()).warnings).toContain('slots');
    expect(computeWatcher(cit({ profession: 'collec', enduring: 0 }), five, town()).warnings).not.toContain('slots');
  });
});

describe('Goule', () => {
  it('is a status worth −5 % death, not given from the survival block', () => {
    expect(computeWatcher(cit({ statuses: ['ghoul'] }), {}, town()).death).toBe(computeWatcher(cit({}), {}, town()).death - 5);
    expect(SURVIVAL_STATUSES).not.toContain('ghoul');
    expect(nextDayStatuses(cit({ statuses: ['ghoul'] }))).toContain('ghoul');
  });
  it('replaces the ghoul flag of older files, in the base and in each plan', () => {
    const old = { ...cit({ id: 'g', statuses: ['drunk'] }), ghoul: true };
    expect(normalizeFile({ version: 1, citizens: [old], bank: {}, watch: [], season: {}, town: town() })!.base.citizens[0].statuses).toEqual(['drunk', 'ghoul']);
    const f = normalizeFile({ version: 2, base: { version: 1, citizens: [old], bank: {}, watch: [], season: {}, town: town() }, plans: [{ name: 'P', own: { statuses: { g: ['terror'] } } }], active: 0 })!;
    expect(f.plans[0].own.statuses.g).toEqual(['terror']);
    expect(composePlan(f).citizens[0].statuses).toEqual(['terror', 'ghoul']);
  });
  it('is shared by every plan of the town, until unset', () => {
    let f = normalizeFile({ version: 1, citizens: [cit({ id: 'g' })], bank: {}, watch: [], season: {}, town: town() })!;
    f = fileReducer(f, { type: 'planNew', copy: false, name: 'B' });
    f = fileReducer(f, { type: 'addStatus', citizenId: 'g', status: 'drunk' });
    f = fileReducer(f, { type: 'addStatus', citizenId: 'g', status: 'ghoul' });
    expect(composePlan(f, 0).citizens[0].statuses).toEqual(['ghoul']);
    expect(composePlan(f, 1).citizens[0].statuses).toEqual(['drunk', 'ghoul']);
    // a file saved while Goule was kept per plan: the town gets it
    const saved = normalizeFile(JSON.parse(JSON.stringify({ ...f, plans: f.plans.map((p) => ({ ...p, own: { ...p.own, statuses: { g: ['ghoul'] } } })), base: { ...f.base, citizens: [cit({ id: 'g' })] } })))!;
    expect(composePlan(saved, 0).citizens[0].statuses).toEqual(['ghoul']);
    f = fileReducer({ ...f, active: 0 }, { type: 'removeStatus', citizenId: 'g', status: 'ghoul' });
    expect(composePlan(f, 1).citizens[0].statuses).toEqual(['drunk']);
  });
});

describe('plan helpers', () => {
  it('watcher cap', () => {
    expect([-1, 0, 1, 2, 3].map((l) => watcherCap(town({ roundPath: l })))).toEqual([0, 10, 20, 40, 40]);
  });
  it('bank left', () => {
    const plan = { version: 1, town: town(), citizens: [], season: {}, bank: { 'bed_#00': 2 }, watch: [{ citizenId: 'a', items: { 'bed_#00': 1 } }] } as Plan;
    expect(bankLeft(plan)['bed_#00']).toBe(1);
  });
  it('reload needs: batteries and water counted separately', () => {
    const plan = {
      version: 1, town: town(), citizens: [cit({ id: 'a' }), cit({ id: 'b' })], season: {}, stock: { 'pile_#00': 1 },
      bank: { 'taser_#00': 2, 'chainsaw_#00': 1, 'watergun_3_#00': 1 },
      watch: [{ citizenId: 'a', items: { 'taser_#00': 2, 'chainsaw_#00': 1 } }, { citizenId: 'b', items: { 'watergun_3_#00': 1 } }],
    } as Plan;
    const r = Object.fromEntries(reloadNeeds(plan).map((x) => [x.resource, x]));
    expect(r['pile_#00'].need).toBe(3);
    expect(r['pile_#00'].stock).toBe(1);
    expect(r['water_#00'].need).toBe(1);
    expect(reloadNeeds({ ...plan, town: town({ armory: false }) }).every((x) => x.need === 0)).toBe(true);
  });
  it('consumption: single-use and breakable items carried tonight', () => {
    const plan = {
      version: 1, town: town(), citizens: [cit({ id: 'a', profession: 'guardian' })], season: {}, bank: { 'coffee_#00': 4, 'cutcut_#00': 1 },
      watch: [{ citizenId: 'a', items: { 'coffee_#00': 2, 'cutcut_#00': 1, 'shield_#00': 1 } }],
    } as Plan;
    const rows = Object.fromEntries(consumption(plan).map((r) => [r.id, r]));
    expect(rows['coffee_#00']).toMatchObject({ fate: 'used', stock: 4, tonight: 2, after: 2, nights: 2 });
    expect(rows['cutcut_#00']).toMatchObject({ fate: 'broken', tonight: 1, after: 0, nights: 1 });
    expect(rows['shield_#00']).toBeUndefined(); // kept intact
    expect(consumption({ ...plan, town: town({ armory: false }) }).every((r) => r.tonight === 0)).toBe(true);
  });
  it('a later day: projected citizens, season watchers, saved items within the bank', () => {
    const a = cit({ id: 'a', pastWatches: 2, statuses: ['drunk'] });
    const b = cit({ id: 'b' });
    const plan = {
      version: 1, town: town({ day: 5 }), citizens: [a, b], bank: { 'coffee_#00': 1 },
      watch: [{ citizenId: 'a', items: {} }], season: { a: [7], b: [6, 7] },
      dayWatch: { 7: [{ citizenId: 'b', items: { 'coffee_#00': 3 } }] },
    } as unknown as Plan;
    // a watches tonight (day 5) only before day 7; drunk turns into hungover the next day, which lasts a day
    expect(projectCitizen(plan, a, 6)).toMatchObject({ pastWatches: 3, statuses: ['hungover'] });
    expect(projectCitizen(plan, a, 7)).toMatchObject({ pastWatches: 3, statuses: [] });
    expect(projectCitizen(plan, b, 7).pastWatches).toBe(1);
    const v = planForDay(plan, 7);
    expect(v.town.day).toBe(7);
    expect(v.watch).toEqual([{ citizenId: 'b', items: { 'coffee_#00': 1 } }, { citizenId: 'a', items: {} }]);
    // tonight's view: the day's stock is what tonight draws (here, older plan: what the watch carries)
    expect(planForDay(plan, 5)).toMatchObject({ watch: plan.watch, bank: {}, view: { day: 5, city: { 'coffee_#00': 1 } } });
  });
  it('statuses', () => {
    expect(addStatus(['drunk'], 'hungover')).toEqual(['hungover']);
    expect(addStatus(['wound1'], 'wound3')).toBeNull();
    expect(nextDayStatuses(cit({ statuses: ['drunk', 'terror', 'wound2'] })).sort()).toEqual(['hungover', 'infection', 'terror', 'wound2']);
  });
  it('auto-fill covers the attack with the safest citizens', () => {
    const plan: Plan = {
      version: 1, town: town({ attackMax: 380, townDef: 330 }), season: {}, watch: [],
      bank: { 'chainsaw_#00': 1, 'coffee_#00': 2 },
      citizens: [cit({ id: 'tired', pastWatches: 6 }), cit({ id: 'fresh' }), cit({ id: 'fresh2', pastWatches: 1 })],
    };
    const watch = autoFill(plan);
    // fresh + chainsaw = 40 < 50 zombies, so the next safest citizen joins; the tired one stays home
    expect(watch.map((w) => w.citizenId)).toEqual(['fresh', 'fresh2']);
    expect(watch[0].items['chainsaw_#00']).toBe(1);
    expect(watch.reduce((a, w) => a + (w.items['coffee_#00'] ?? 0), 0)).toBe(2);
    expect(computeWatch({ ...plan, watch }).total).toBeGreaterThanOrEqual(50);
  });
  it('season range: never before tonight, clamped to 60 days', () => {
    const p = { version: 1, town: town(), citizens: [], bank: {}, season: {}, watch: [] } as Plan;
    expect(seasonDays(p)).toEqual([9, 10, 11, 12, 13, 14, 15]);
    expect(seasonDays({ ...p, seasonRange: { from: 3, to: 40 } })).toHaveLength(32);
    expect(seasonDays({ ...p, seasonRange: { from: 12, to: 500 } })).toHaveLength(60);
  });
  it('current day: never before the plan\'s start day; the days before it stay, a week after it by default', () => {
    const p = { version: 1, town: town(), citizens: [], bank: {}, season: {}, watch: [] } as Plan;
    expect(currentDay(p)).toBe(9);
    expect(currentDay({ ...p, currentDay: 4 })).toBe(9);
    expect(currentDay(reducer(p, { type: 'currentDay', day: 3 }))).toBe(9);
    const later = reducer(p, { type: 'currentDay', day: 11 });
    expect(currentDay(later)).toBe(11);
    expect(seasonDays(later)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(seasonDays({ ...later, seasonRange: { from: 9, to: 12 } })).toEqual([9, 10, 11, 12]);
    // kept in the saved file, shared by every plan
    expect(composePlan(normalizeFile(fileOf(later))!).currentDay).toBe(11);
  });
  it('season projection adds fatigue for each planned watch', () => {
    const c = cit({ id: 'a', pastWatches: 2 });
    const plan = { version: 1, town: town(), citizens: [c], bank: {}, season: { a: [10, 11] }, watch: [{ citizenId: 'a', items: {} }] } as Plan;
    expect(projectSeason(plan, c, [9, 10, 11, 12]).map((x) => x.death)).toEqual([12, 17, 28, 38]);
  });
});

describe('watch of a later day', () => {
  it('adding, giving items and removing write back to the season plan', async () => {
    const { reducer } = await import('../state');
    let plan = {
      version: 1, town: town({ day: 5 }), citizens: [cit({ id: 'a' }), cit({ id: 'b' })], bank: { 'coffee_#00': 3 },
      watch: [{ citizenId: 'a', items: { 'coffee_#00': 2 } }], season: {},
    } as unknown as Plan;
    const on8 = (action: Parameters<typeof reducer>[1]) => (plan = reducer(plan, { type: 'onDay', day: 8, action }));
    on8({ type: 'addWatcher', citizenId: 'b' });
    expect(plan.season.b).toEqual([8]);
    on8({ type: 'moveItem', itemId: 'coffee_#00', from: { kind: 'bank' }, to: { kind: 'watcher', citizenId: 'b' } });
    expect(plan.dayWatch?.[8]).toEqual([{ citizenId: 'b', items: { 'coffee_#00': 1 } }]);
    expect(plan.watch[0].items['coffee_#00']).toBe(2); // tonight untouched; day 8 gets the coffee tonight leaves
    on8({ type: 'addStatus', citizenId: 'b', status: 'drunk' });
    expect(plan.citizens[1].statuses).toEqual([]); // projected, not editable on a later day
    on8({ type: 'removeWatcher', citizenId: 'b' });
    expect(plan.season.b).toEqual([]);
    expect(plan.dayWatch?.[8]).toBeUndefined();
  });
});

describe('town figures of later days', () => {
  it('game attack range, typed values, town defense carried over', async () => {
    const { reducer } = await import('../state');
    // PrepareZombieAttackEstimationAction, day 24: 1.1·(23·0.75+2.5)³ and 1.1·(24·0.75+3.5)³
    expect(attackRange(24)).toEqual({ min: 8474, max: 10932 });
    expect(attackRange(1)).toEqual({ min: 26, max: 38 }); // 0.75·3.25³, 0.5·4.25³
    let plan = { version: 1, town: town({ day: 5, townDef: 300 }), citizens: [], bank: {}, watch: [], season: {} } as unknown as Plan;
    expect(townForDay(plan, 6)).toMatchObject({ day: 6, ...{ attackMin: attackRange(6).min, attackMax: attackRange(6).max }, townDef: 300 });
    plan = reducer(plan, { type: 'dayTown', day: 7, patch: { attackMax: 900, townDef: 450 } });
    expect(townForDay(plan, 7)).toMatchObject({ attackMax: 900, townDef: 450 });
    expect(townForDay(plan, 8).townDef).toBe(450); // kept until changed
    expect(townForDay(plan, 6).townDef).toBe(300);
    plan = reducer(plan, { type: 'dayTown', day: 7, patch: { attackMax: null, townDef: null } });
    expect(plan.dayTown?.[7]).toBeUndefined();
    // the dump adds to the town defense for its night only
    plan = reducer(plan, { type: 'dayTown', day: 7, patch: { attackMax: 900, townDef: 450, dump: 100 } });
    expect(computeWatch(planForDay(plan, 7)).need).toBe(900 - 450 - 100);
    expect(townForDay(plan, 8).dump).toBe(0);
    plan = reducer(plan, { type: 'dayTown', day: 5, patch: { dump: 40 } });
    expect(plan.town.dump).toBe(40);
    plan = reducer(plan, { type: 'dayTown', day: 5, patch: { attackMax: 700 } });
    expect(plan.town.attackMax).toBe(700); // tonight = town settings
  });
});

describe('scenarios', () => {
  it('several versions of a day: copy, switch back and forth, delete', async () => {
    const { reducer } = await import('../state');
    let plan = {
      version: 1, town: town({ day: 5 }), citizens: [cit({ id: 'a' }), cit({ id: 'b' })], bank: { 'coffee_#00': 1 },
      watch: [{ citizenId: 'a', items: { 'coffee_#00': 1 } }], season: {},
    } as unknown as Plan;
    const go = (a: Parameters<typeof reducer>[1]) => (plan = reducer(plan, a));
    // tonight: B starts as a copy of A, then gets b instead of a
    go({ type: 'scenarioNew', day: 5, copy: true, name: 'B', firstName: 'A' });
    expect(plan.scenarios?.[5]).toMatchObject({ active: 1, list: [{ name: 'A' }, { name: 'B' }] });
    go({ type: 'removeWatcher', citizenId: 'a' });
    go({ type: 'addWatcher', citizenId: 'b' });
    go({ type: 'scenarioSwitch', day: 5, index: 0 });
    expect(plan.watch).toEqual([{ citizenId: 'a', items: { 'coffee_#00': 1 } }]);
    go({ type: 'scenarioSwitch', day: 5, index: 1 });
    expect(plan.watch).toEqual([{ citizenId: 'b', items: {} }]);
    // a later day: an empty scenario clears who watches that day in the season plan, switching back restores it
    go({ type: 'onDay', day: 7, action: { type: 'addWatcher', citizenId: 'a' } });
    go({ type: 'scenarioNew', day: 7, copy: false, name: 'Rest', firstName: 'A' });
    expect(plan.season.a).toEqual([]);
    go({ type: 'scenarioSwitch', day: 7, index: 0 });
    expect(plan.season.a).toEqual([7]);
    // deleting the active scenario falls back on its neighbour
    go({ type: 'scenarioDelete', day: 5, index: 1 });
    expect(plan.scenarios?.[5]).toMatchObject({ active: 0, list: [{ name: 'A' }] });
    expect(plan.watch[0].citizenId).toBe('a');
    go({ type: 'scenarioRename', day: 5, index: 0, name: ' Plan prudent ', firstName: 'A' });
    expect(plan.scenarios?.[5].list[0].name).toBe('Plan prudent');
  });
});

describe('stock across planned nights', () => {
  it('single-use items and batteries go, repairable items stay, later days get what is left', () => {
    const plan = {
      version: 1, town: town({ day: 5 }), citizens: [cit({ id: 'a' }), cit({ id: 'b' })],
      bank: { 'coffee_#00': 3, 'cutcut_#00': 1, 'taser_#00': 1 }, stock: { 'pile_#00': 1 },
      watch: [{ citizenId: 'a', items: { 'coffee_#00': 2, 'cutcut_#00': 1, 'taser_#00': 1 } }],
      season: { b: [6] }, dayWatch: { 6: [{ citizenId: 'b', items: { 'coffee_#00': 2, 'cutcut_#00': 1, 'taser_#00': 1 } }] },
    } as unknown as Plan;
    const [d5, d6] = dayStates(plan, 6);
    expect(d5.used).toEqual({ 'coffee_#00': 2, 'pile_#00': 1 });
    expect(d6.bank).toEqual({ 'coffee_#00': 1, 'cutcut_#00': 1, 'taser_#00': 1 });
    expect(d6.stock['pile_#00']).toBe(0);
    expect(d6.short).toEqual({ 'coffee_#00': 1 }); // b wanted 2 coffees, only 1 left
    expect(planForDay(plan, 6).watch[0].items).toEqual({ 'coffee_#00': 1, 'cutcut_#00': 1, 'taser_#00': 1 });
    // without the Armory nothing is used up
    expect(dayStates({ ...plan, town: town({ day: 5, armory: false }) }, 6)[1].bank['coffee_#00']).toBe(3);
  });
});

describe('alcohol and drugs', () => {
  it('merged stocks from the game; tonight each drunk / drugged watcher takes one', () => {
    expect(RESOURCES.get('alcohol')?.members?.map((m) => m.id)).toContain('vodka_#00');
    expect(RESOURCES.get('alcohol')?.members?.map((m) => m.id)).not.toContain('beta_drug_bad_#00'); // drunk only by chance
    expect(RESOURCES.get('drugs')?.members?.map((m) => m.id)).toEqual(expect.arrayContaining(['drug_#00', 'xanax_#00']));
    expect(RESOURCES.get('drugs')?.members?.map((m) => m.id)).not.toContain('drug_random_#00'); // can addict on the first dose
    const plan = {
      version: 1, town: town({ day: 5 }), bank: {}, season: {}, stock: { alcohol: 2, drugs: 1 },
      citizens: [cit({ id: 'a', statuses: ['drunk'] }), cit({ id: 'b', statuses: ['drugged'] }), cit({ id: 'c', statuses: ['drunk'] })],
      watch: [{ citizenId: 'a', items: {} }, { citizenId: 'b', items: {} }],
    } as unknown as Plan;
    const [d5, d6] = dayStates(plan, 6);
    expect(d5.used).toMatchObject({ alcohol: 1, drugs: 1 }); // c is drunk but not on the watch
    expect(d6.stock).toMatchObject({ alcohol: 1, drugs: 0 });
    // doped guard dog: the tamer feeds it a steak each night
    expect(RESOURCES.get('steak')?.members?.map((m) => m.id)).toEqual(['meat_#00']);
    const dog = { ...plan, stock: { steak: 2 }, citizens: [cit({ id: 'a', statuses: ['tamer_guard_2'] })], watch: [{ citizenId: 'a', items: {} }] } as Plan;
    expect(dayStates(dog, 6)[1].stock).toMatchObject({ steak: 1 });
  });
});

describe('survival statuses planned on later days', () => {
  it('drunk on a later day lowers the death chance, uses alcohol, and is refused the hungover day after', () => {
    let plan = {
      version: 1, town: town({ day: 5 }), bank: {}, season: { a: [6, 7, 8] }, stock: { alcohol: 3 },
      citizens: [cit({ id: 'a' })], watch: [],
    } as unknown as Plan;
    const before = projectSeason(plan, plan.citizens[0], [6])[0].death;
    plan = reducer(plan, { type: 'onDay', day: 6, action: { type: 'addStatus', citizenId: 'a', status: 'drunk' } });
    expect(plan.dayStatus).toEqual({ 6: { a: ['drunk'] } });
    const [d6, d7] = projectSeason(plan, plan.citizens[0], [6, 7]);
    expect(d6.death).toBe(before - 2);
    expect(d7.statuses).toContain('hungover');
    // the game refuses alcohol while hungover
    expect(reducer(plan, { type: 'onDay', day: 7, action: { type: 'addStatus', citizenId: 'a', status: 'drunk' } })).toBe(plan);
    // only survival statuses can be planned
    expect(reducer(plan, { type: 'onDay', day: 8, action: { type: 'addStatus', citizenId: 'a', status: 'terror' } })).toBe(plan);
    expect(dayStates(plan, 7)[1].used).toMatchObject({ alcohol: 1 });
    expect(dayStates(plan, 7)[2].stock).toMatchObject({ alcohol: 2 });
    plan = reducer(plan, { type: 'onDay', day: 6, action: { type: 'removeStatus', citizenId: 'a', status: 'drunk' } });
    expect(plan.dayStatus).toEqual({});
  });

  const rested = (season: Record<string, number[]>, statuses: string[] = []) => ({
    version: 1, town: town({ day: 5 }), bank: {}, season, stock: { alcohol: 3 },
    citizens: [cit({ id: 'a', statuses })], watch: [],
  } as unknown as Plan);
  const on = (plan: Plan, day: number, type: 'addStatus' | 'removeStatus', status: string) =>
    reducer(plan, { type: 'onDay', day, action: { type, citizenId: 'a', status } });
  const statusesOn = (plan: Plan, day: number) => projectCitizen(plan, plan.citizens[0], day).statuses;

  it('a drunk watcher taken off the watch does not wake up hungover', () => {
    let plan = on(rested({ a: [6, 7] }), 6, 'addStatus', 'drunk');
    expect(statusesOn(plan, 7)).toEqual(['hungover']);
    plan = reducer(plan, { type: 'toggleSeason', citizenId: 'a', day: 6, on: false });
    expect(statusesOn(plan, 6)).toEqual([]);
    expect(statusesOn(plan, 7)).toEqual([]);
    expect(dayStates(plan, 6)[1].used.alcohol).toBeUndefined();
    // watching again: the planned drink is back
    plan = reducer(plan, { type: 'toggleSeason', citizenId: 'a', day: 6, on: true });
    expect(statusesOn(plan, 7)).toEqual(['hungover']);
    // tonight too: drunk but not watching
    expect(statusesOn(rested({}, ['drunk']), 6)).toEqual([]);
    expect(statusesOn({ ...rested({}, ['drunk']), watch: [{ citizenId: 'a', items: {} }] }, 6)).toEqual(['hungover']);
  });

  it('the hangover can be taken away (then alcohol is allowed again) or given', () => {
    let plan = on(rested({ a: [6, 7] }), 6, 'addStatus', 'drunk');
    plan = on(plan, 7, 'removeStatus', 'hungover');
    expect(plan.dayStatus?.[7]).toEqual({ a: ['-hungover'] });
    expect(statusesOn(plan, 7)).toEqual([]);
    plan = on(plan, 7, 'addStatus', 'drunk');
    expect(statusesOn(plan, 7)).toEqual(['drunk']);
    // given back: the removal goes, the drink planned that day is replaced by the hangover
    plan = on(plan, 7, 'addStatus', 'hungover');
    expect(statusesOn(plan, 7)).toEqual(['hungover']);
    // on a resting day, and lasting that day only
    const r = on(rested({}), 6, 'addStatus', 'hungover');
    expect([statusesOn(r, 6), statusesOn(r, 7)]).toEqual([['hungover'], []]);
  });

  it('hooked and ghoul are given from a day on, resting or not, and taken away from a day on', () => {
    let plan = on(rested({}), 6, 'addStatus', 'addict');
    plan = on(plan, 7, 'addStatus', 'ghoul');
    expect([5, 6, 7, 9].map((d) => statusesOn(plan, d))).toEqual([[], ['addict'], ['addict', 'ghoul'], ['addict', 'ghoul']]);
    expect(projectSeason(plan, plan.citizens[0], [6])[0].death).toBe(projectSeason(rested({}), plan.citizens[0], [6])[0].death + 6);
    plan = on(plan, 8, 'removeStatus', 'addict');
    expect([7, 8, 9].map((d) => statusesOn(plan, d))).toEqual([['addict', 'ghoul'], ['ghoul'], ['ghoul']]);
    // tonight's status taken away on a later day
    const t = on(rested({}, ['addict']), 7, 'removeStatus', 'addict');
    expect([statusesOn(t, 6), statusesOn(t, 7)]).toEqual([['addict'], []]);
    // kept through a save
    const f = normalizeFile({ version: 1, citizens: plan.citizens, bank: {}, watch: [], season: {}, town: plan.town, dayStatus: plan.dayStatus })!;
    expect(f.base.dayStatus).toBeUndefined();
    expect(composePlan(f, 0).dayStatus).toEqual(plan.dayStatus);
  });
});

describe('passing a status to another citizen', () => {
  it('moves it tonight and on a planned later day', () => {
    let plan = {
      version: 1, town: town({ day: 5 }), bank: {}, season: { a: [6], b: [6] }, stock: {},
      citizens: [cit({ id: 'a', profession: 'tamer', statuses: ['drunk'] }), cit({ id: 'b', profession: 'tamer' })], watch: [],
    } as unknown as Plan;
    plan = reducer(plan, transferStatus('a', 'b', 'drunk'));
    expect(plan.citizens.map((c) => c.statuses)).toEqual([[], ['drunk']]);
    plan = reducer(plan, { type: 'onDay', day: 6, action: { type: 'addStatus', citizenId: 'a', status: 'tamer_guard_1' } });
    plan = reducer(plan, { type: 'onDay', day: 6, action: transferStatus('a', 'b', 'tamer_guard_1') });
    expect(plan.dayStatus).toEqual({ 6: { b: ['tamer_guard_1'] } });
  });
});

describe('Bassin: every citizen in town bathes every day', () => {
  const smell = (o: Partial<Citizen> = {}) => cit({ statuses: ['good_smell'], ...o });
  it('a bath counts while the counter is under the fatigue %, and only with the good smell and the pool', () => {
    const pool = town({ pool: true });
    expect(poolBath(smell({ pastWatches: 2 }), pool)).toBe(1);
    expect(poolBath(smell({ pastWatches: 1, baths: 1 }), pool)).toBe(1); // at the cap
    expect(poolBath(smell({ pastWatches: 10 }), pool)).toBe(0); // fatigue read out of range: 0
    expect(poolBath(cit({ pastWatches: 2 }), pool)).toBe(0); // skipped the bath
    expect(poolBath(smell({ pastWatches: 2 }), town())).toBe(0); // no pool
  });
  it("tonight's bath lowers the death chance; the aroma takes away wound and terror", () => {
    const c = computeWatcher(smell({ pastWatches: 2 }), {}, town({ pool: true }));
    expect(c.death).toBe(11);
    expect(c.deathLines.find((l) => l.k === 'baths')).toEqual({ k: 'baths', value: -1 }); // no counter shown
    expect([c.wound, c.terror]).toEqual([0, 0]);
  });
  const plan = (o: Partial<Plan> = {}, c = smell({ pastWatches: 2 })) => ({
    version: 1, town: town({ pool: true }), citizens: [c], bank: {}, season: { a: [10, 11] }, watch: [{ citizenId: 'a', items: {} }], ...o,
  }) as Plan;
  it('baths go on every later day, resting or not, and the counter carries over', () => {
    const cells = projectSeason(plan(), plan().citizens[0], [9, 10, 11, 12]);
    expect(cells.map((x) => x.death)).toEqual([11, 15, 25, 34]); // without the pool: 12, 17, 28, 38
    expect(cells.every((x) => x.statuses.includes('good_smell'))).toBe(true);
    // baths typed tonight are kept on later days
    const typed = plan({ town: town() }, cit({ pastWatches: 2, baths: 3 }));
    expect(projectSeason(typed, typed.citizens[0], [10])[0].death).toBe(14);
  });
  it('the bath taken away on a day: no aroma, no bath that day, the next ones go on', () => {
    let p = reducer(plan(), { type: 'onDay', day: 10, action: { type: 'removeStatus', citizenId: 'a', status: 'good_smell' } });
    expect(p.dayStatus).toEqual({ 10: { a: ['-good_smell'] } });
    const cells = projectSeason(p, p.citizens[0], [10, 11, 12]);
    expect(cells.map((x) => x.death)).toEqual([16, 26, 35]);
    expect(cells[0].statuses).not.toContain('good_smell');
    p = reducer(p, { type: 'onDay', day: 10, action: { type: 'addStatus', citizenId: 'a', status: 'good_smell' } });
    expect(p.dayStatus ?? {}).toEqual({});
  });
  it("built tonight: today's bath for everyone in town, in every plan; taken away with the pool", () => {
    const c2 = cit({ id: 'b', away: true });
    let f = fileOf(plan({ town: town() }, cit({ pastWatches: 2 })));
    f = fileReducer({ ...f, base: { ...f.base, citizens: [...f.base.citizens, c2] } }, { type: 'planNew', name: 'B', copy: true });
    f = fileReducer(f, { type: 'town', patch: { pool: true } });
    for (const i of [0, 1]) expect(composePlan(f, i).citizens.map((c) => c.statuses)).toEqual([['good_smell'], []]);
    // skipped by hand, the rest stays
    f = fileReducer(f, { type: 'removeStatus', citizenId: 'a', status: 'good_smell' });
    expect(composePlan(f).citizens[0].statuses).toEqual([]);
    expect(composePlan(f, 0).citizens[0].statuses).toEqual(['good_smell']);
    f = fileReducer(f, { type: 'town', patch: { pool: false } });
    expect(composePlan(f, 0).citizens[0].statuses).toEqual([]);
  });
  it('planned on a day: baths from that day on', () => {
    const p = reducer(plan({ town: town() }, cit({ pastWatches: 2 })), { type: 'build', key: 'pool', day: 10 });
    expect(townForDay(p, 9).pool).toBeFalsy();
    expect(townForDay(p, 10).pool).toBe(true);
    const cells = projectSeason(p, p.citizens[0], [9, 10, 11, 12]);
    expect(cells.map((x) => x.death)).toEqual([12, 16, 26, 35]);
    expect(cells.map((x) => x.statuses.includes('good_smell'))).toEqual([false, true, true, true]);
    // no bath to give on a later day the pool is not built yet
    const q = reducer(p, { type: 'build', key: 'pool', day: 11 });
    expect(reducer(q, { type: 'onDay', day: 10, action: { type: 'addStatus', citizenId: 'a', status: 'good_smell' } })).toBe(q);
  });
});

describe('buildings planned on later days', () => {
  it('count from their day on: more watchers, lower death chance, armory consumption', () => {
    let plan = {
      version: 1, town: town({ day: 5, roundPath: 0, guardroom: false, armory: false }), bank: { 'coffee_#00': 2 }, season: { a: [6, 7] }, stock: {},
      citizens: [cit({ id: 'a' })], watch: [],
    } as unknown as Plan;
    plan = reducer(plan, { type: 'build', key: 'guardroom', day: 7 });
    plan = reducer(plan, { type: 'build', key: 'roundPath:2', day: 7 });
    plan = reducer(plan, { type: 'build', key: 'armory', day: 6 });
    plan = reducer(plan, { type: 'build', key: 'ikea', day: 5 }); // tonight: Town tab, ignored
    expect(plan.builds).toEqual({ guardroom: 7, 'roundPath:2': 7, armory: 6 });
    expect(watcherCap(townForDay(plan, 6))).toBe(10);
    expect(watcherCap(townForDay(plan, 7))).toBe(40);
    const [d6, d7] = projectSeason(plan, plan.citizens[0], [6, 7]);
    expect(d6.death - d7.death).toBeGreaterThanOrEqual(5 - 1); // guardroom −5 % (one more watch of fatigue on day 7)
    expect(townForDay(plan, 6).armory).toBe(true);
    plan = reducer(plan, { type: 'build', key: 'guardroom', day: null });
    expect(plan.builds).toEqual({ 'roundPath:2': 7, armory: 6 });
  });
});

describe('unknown attacks', () => {
  it('the game draw has its mean at 3/8 and its median at 1/3 of the range', () => {
    // PrepareZombieAttackEstimationAction: value = rand(min, max), drawn again once if above the middle
    const draws: number[] = [];
    for (let i = 0; i < 200000; i++) {
      let v = Math.random();
      if (v > 0.5) v = Math.random();
      draws.push(v);
    }
    draws.sort((a, b) => a - b);
    expect(draws.reduce((a, b) => a + b, 0) / draws.length).toBeCloseTo(ATTACK_MEAN, 2);
    expect(draws[draws.length / 2]).toBeCloseTo(ATTACK_MEDIAN, 2);
  });
  it('later days without a typed attack follow the town rule', () => {
    const base = { version: 1, bank: {}, season: {}, citizens: [], watch: [] } as unknown as Plan;
    const r = attackRange(24);
    expect(townForDay({ ...base, town: town({ day: 20 }) }, 24).attackMax).toBe(r.max); // default: maximum
    const mean = r.min + 0.375 * (r.max - r.min);
    const p = { ...base, town: town({ day: 20, unknownAttack: { mode: 'mean', meanMargin: 10, medianMargin: 0 } }) };
    expect(townForDay(p, 24)).toMatchObject({ attackMin: Math.round(mean * 0.9), attackMax: Math.round(mean * 1.1) });
    const q = { ...base, town: town({ day: 20, unknownAttack: { mode: 'median', meanMargin: 10, medianMargin: 0 } }) };
    expect(townForDay(q, 24).attackMax).toBe(Math.round(r.min + (r.max - r.min) / 3));
    // a typed attack wins
    expect(townForDay({ ...p, dayTown: { 24: { attackMax: 9000 } } }, 24).attackMax).toBe(9000);
  });
});

describe('several plans de veille for one town', () => {
  const start = () => fileOf({
    version: 1, town: town({ day: 5, guardroom: false }), bank: { 'coffee_#00': 2 }, season: {}, stock: {},
    citizens: [cit({ id: 'a', name: 'A' }), cit({ id: 'b', name: 'B', statuses: ['wound1'] })], watch: [{ citizenId: 'a', items: {} }],
  } as unknown as Plan);

  it('a copied plan is independent; shared changes show in every plan', () => {
    let f = fileReducer(start(), { type: 'planNew', copy: true, name: 'Plan 2' });
    expect(f.active).toBe(1);
    f = fileReducer(f, { type: 'addWatcher', citizenId: 'b' });
    f = fileReducer(f, { type: 'build', key: 'guardroom', day: 7 });
    f = fileReducer(f, { type: 'addStatus', citizenId: 'a', status: 'drunk' });
    f = fileReducer(f, { type: 'dayTown', day: 6, patch: { attackMax: 999 } }); // shared
    f = fileReducer(f, { type: 'setBank', itemId: 'coffee_#00', count: 5 }); // shared
    const p1 = composePlan(f, 0), p2 = composePlan(f, 1);
    expect(p1.watch.map((w) => w.citizenId)).toEqual(['a']);
    expect(p2.watch.map((w) => w.citizenId)).toEqual(['a', 'b']);
    expect(p1.builds).toEqual({});
    expect(p2.builds).toEqual({ guardroom: 7 });
    expect(p1.citizens[0].statuses).toEqual([]);
    expect(p2.citizens[0].statuses).toEqual(['drunk']);
    expect(p1.citizens[1].statuses).toEqual(['wound1']); // facts copied
    for (const p of [p1, p2]) {
      expect(p.dayTown?.[6]?.attackMax).toBe(999);
      expect(p.bank['coffee_#00']).toBe(5);
    }
  });

  it('an empty plan keeps tonight statuses only; deleting a citizen cleans every plan; the last plan stays', () => {
    let f = fileReducer(start(), { type: 'toggleSeason', citizenId: 'a', day: 6, on: true });
    f = fileReducer(f, { type: 'planNew', copy: false, name: 'Vide' });
    expect(composePlan(f).watch).toEqual([]);
    expect(composePlan(f).season).toEqual({});
    expect(composePlan(f).citizens[1].statuses).toEqual(['wound1']);
    f = fileReducer(f, { type: 'planSwitch', index: 0 });
    f = fileReducer(f, { type: 'deleteCitizen', id: 'a' });
    expect(composePlan(f, 0).season).toEqual({});
    expect(f.plans.every((p) => !('a' in p.own.statuses))).toBe(true);
    f = fileReducer(f, { type: 'planDelete', index: 1 });
    expect(fileReducer(f, { type: 'planDelete', index: 0 })).toBe(f);
  });

  it('an older single plan becomes a town with one plan', () => {
    const old = { version: 1, town: town(), bank: {}, season: {}, citizens: [cit()], watch: [{ citizenId: 'a', items: {} }] };
    const f = normalizeFile(JSON.parse(JSON.stringify(old)))!;
    expect(f.plans.map((p) => p.name)).toEqual(['Plan 1']);
    expect(composePlan(f).watch.map((w) => w.citizenId)).toEqual(['a']);
    const again = normalizeFile(JSON.parse(JSON.stringify(f)))!; // saved and loaded: stable
    expect(normalizeFile(JSON.parse(JSON.stringify(again)))).toEqual(again);
    expect(composePlan(again).watch.map((w) => w.citizenId)).toEqual(['a']);
  });
});

describe('two-step watch: each day draws from the town, then shares it out', () => {
  const base = () => ({
    version: 1, town: town({ day: 5 }), citizens: [cit({ id: 'a' }), cit({ id: 'b' })], stock: {},
    bank: { 'coffee_#00': 3, 'cutcut_#00': 1, 'taser_#00': 1 }, watch: [], season: { b: [6] }, draw: {},
  } as unknown as Plan);

  it('single-use items drawn are spent that night, repairable and reloadable ones come back', () => {
    const plan = { ...base(), draw: { 5: { 'coffee_#00': 2, 'cutcut_#00': 1, 'taser_#00': 1 } }, watch: [{ citizenId: 'a', items: { 'coffee_#00': 1, 'taser_#00': 1 } }] };
    const [d5, d6] = dayStates(plan, 6);
    expect(d5.drawn).toEqual({ 'coffee_#00': 2, 'cutcut_#00': 1, 'taser_#00': 1 });
    expect(d5.used).toMatchObject({ 'coffee_#00': 2, 'pile_#00': 1 }); // both coffees drawn are planned for the night
    expect(d6.bank).toEqual({ 'coffee_#00': 1, 'cutcut_#00': 1, 'taser_#00': 1 });
    // tonight's view: the day's stock, what is left to hand out, what the town can still spare
    const v = planForDay(plan, 5);
    expect(v.bank).toEqual(d5.drawn);
    expect(bankLeft(v)).toMatchObject({ 'coffee_#00': 1, 'cutcut_#00': 1, 'taser_#00': 0 });
    expect(v.view?.reserve).toEqual({ 'coffee_#00': 1 });
  });

  it('items drawn for the day count in the watch defense before they are handed out', () => {
    const watch = [{ citizenId: 'a', items: {} }];
    const none = computeWatch(planForDay({ ...base(), watch }, 5));
    const drawn = { ...base(), watch, draw: { 5: { 'cutcut_#00': 1 } } };
    const tot = computeWatch(planForDay(drawn, 5));
    const def = itemDefense(item('cutcut_#00'), town({ day: 5 }));
    expect(def).toBeGreaterThan(0);
    expect(tot.undealt).toBe(def);
    expect(tot.raw).toBe(none.raw + def);
    // handed out: the same defense, now carried
    const given = reducer(drawn, { type: 'moveItem', itemId: 'cutcut_#00', from: { kind: 'bank' }, to: { kind: 'watcher', citizenId: 'a' } });
    const after = computeWatch(planForDay(given, 5));
    expect(after.undealt).toBe(0);
    expect(after.raw).toBe(tot.raw);
    // nobody on the watch to carry it: nothing
    expect(computeWatch(planForDay({ ...drawn, watch: [] }, 5)).total).toBe(0);
    // auto-fill only counts what its watchers carry: with an attack one loaded watcher does not cover (but would with
    // the items drawn and left over), it still takes a second watcher
    const big = { ...base(), bank: { 'cutcut_#00': 20 }, draw: { 5: { 'cutcut_#00': 20 } } };
    const v = planForDay(big, 5);
    const first = autoFill(v).slice(0, 1);
    const carried = computeWatch({ ...v, watch: first, view: undefined }).total;
    expect(computeWatch({ ...v, watch: first }).total).toBeGreaterThan(carried + 1);
    const attack = v.town.attackMax - computeWatch(v).need + carried + 1;
    const hard = { ...big, town: town({ day: 5, attackMin: attack, attackMax: attack }) };
    expect(autoFill(planForDay(hard, 5)).map((w) => w.citizenId)).toEqual(['a', 'b']);
  });

  it('a later day drawing a single-use item keeps it out of the reserve of the days before', () => {
    const plan = { ...base(), draw: { 6: { 'coffee_#00': 2 } } };
    expect(planForDay(plan, 5).view?.reserve['coffee_#00']).toBe(1); // 3 in town, 2 kept for day 6
    expect(planForDay(plan, 6).view?.reserve['coffee_#00']).toBe(1);
    // more than the town holds: the day's stock is cut, the rest shows as an error
    const over = { ...plan, draw: { 5: { 'coffee_#00': 2 }, 6: { 'coffee_#00': 2 } } };
    expect(dayStates(over, 6)[1]).toMatchObject({ drawn: { 'coffee_#00': 1 }, over: { 'coffee_#00': 1 } });
    expect(planForDay(over, 5).view?.reserve['coffee_#00']).toBeUndefined();
  });

  it('sharing out the day stock, and taking an item it lacks only if the town can spare one', () => {
    let plan: Plan = { ...base(), watch: [{ citizenId: 'a', items: {} }], draw: { 5: { 'coffee_#00': 1 }, 6: { 'coffee_#00': 1 } } };
    const give = (from: 'bank' | 'city') => reducer(plan, { type: 'moveItem', itemId: 'coffee_#00', from: { kind: from }, to: { kind: 'watcher', citizenId: 'a' } });
    plan = give('bank');
    expect(plan.watch[0].items).toEqual({ 'coffee_#00': 1 });
    expect(plan.draw?.[5]).toEqual({ 'coffee_#00': 1 });
    plan = give('bank'); // none left in the day's stock: drawn from the town (3 − 1 tonight − 1 for day 6 = 1 spare)
    expect(plan.watch[0].items).toEqual({ 'coffee_#00': 2 });
    expect(plan.draw?.[5]).toEqual({ 'coffee_#00': 2 });
    expect(give('bank')).toBe(plan); // no spare left: day 6 keeps its coffee
    expect(give('city')).toBe(plan);
    // back to the day's stock (still drawn), then back to the town (no longer drawn)
    plan = reducer(plan, { type: 'moveItem', itemId: 'coffee_#00', from: { kind: 'watcher', citizenId: 'a' }, to: { kind: 'bank' } });
    expect(plan.draw?.[5]).toEqual({ 'coffee_#00': 2 });
    plan = reducer(plan, { type: 'moveItem', itemId: 'coffee_#00', from: { kind: 'bank' }, to: { kind: 'city' } });
    expect(plan.draw?.[5]).toEqual({ 'coffee_#00': 1 });
    expect(plan.watch[0].items).toEqual({ 'coffee_#00': 1 });
  });

  it('the draw of a later day: more only within the spare, fewer takes items back from the watchers', () => {
    let plan: Plan = { ...base(), dayWatch: { 6: [{ citizenId: 'b', items: { 'cutcut_#00': 1 } }] }, draw: { 6: { 'cutcut_#00': 1 } } };
    const draw = (count: number) => (plan = reducer(plan, { type: 'onDay', day: 6, action: { type: 'draw', itemId: 'cutcut_#00', count } }));
    expect(draw(3)).toMatchObject({ draw: { 6: { 'cutcut_#00': 1 } } }); // the town has a single one
    draw(0);
    expect(plan.draw?.[6]).toBeUndefined();
    expect(plan.dayWatch?.[6]).toEqual([{ citizenId: 'b', items: {} }]);
  });

  it('older plans draw what their watchers carry, so nothing moves', () => {
    const old = {
      version: 1, town: town({ day: 5 }), citizens: [cit({ id: 'a' }), cit({ id: 'b' })], stock: {},
      bank: { 'coffee_#00': 3 }, watch: [{ citizenId: 'a', items: { 'coffee_#00': 2 } }],
      season: { b: [6] }, dayWatch: { 6: [{ citizenId: 'b', items: { 'coffee_#00': 2 } }] },
    };
    const f = normalizeFile(old)!;
    const p = composePlan(f);
    expect(p.draw).toEqual({ 5: { 'coffee_#00': 2 }, 6: { 'coffee_#00': 2 } });
    expect(dayStates(p, 6).map((s) => [s.used, s.short, s.watch])).toEqual(dayStates(old as unknown as Plan, 6).map((s) => [s.used, s.short, s.watch]));
  });

  it('worn items (torch…) come back as their worn version, which can be drawn the next day', () => {
    expect(item('torch_#00')).toMatchObject({ fate: 'worn', reload: { empty: 'torch_off_#00' } });
    expect(item('cinema_#00').fate).toBe('worn'); // its lens is not a watch item: nothing comes back to the bank
    const plan = { ...base(), bank: { 'torch_#00': 2, 'cinema_#00': 1 }, draw: { 5: { 'torch_#00': 1, 'cinema_#00': 1 } } } as Plan;
    const [d5, d6] = dayStates(plan, 6);
    expect(d5.used).toMatchObject({ 'torch_#00': 1, 'cinema_#00': 1 });
    expect(d6.bank).toEqual({ 'torch_#00': 1, 'torch_off_#00': 1 });
    // a later day drawing the torch keeps it out of the reserve before
    expect(planForDay({ ...plan, draw: { 6: { 'torch_#00': 2 } } }, 5).view?.reserve['torch_#00']).toBeUndefined();
  });

  it('Robinetterie: water weapons use no water ration', () => {
    const plan = {
      ...base(), bank: { 'watergun_3_#00': 1, 'taser_#00': 1 }, stock: { 'water_#00': 2, 'pile_#00': 2 },
      watch: [{ citizenId: 'a', items: { 'watergun_3_#00': 1, 'taser_#00': 1 } }], draw: { 5: { 'watergun_3_#00': 1, 'taser_#00': 1 } },
    } as Plan;
    expect(dayStates(plan, 5)[0].used).toEqual({ 'water_#00': 1, 'pile_#00': 1 });
    const valve = { ...plan, town: town({ day: 5, valve: true }) };
    expect(dayStates(valve, 5)[0].used).toEqual({ 'pile_#00': 1 });
    expect(reloadNeeds(valve).find((r) => r.resource === 'water_#00')).toMatchObject({ need: 0, free: true });
    // planned for a later day
    const later = reducer(plan, { type: 'build', key: 'valve', day: 6 });
    expect(townForDay(later, 6).valve).toBe(true);
  });
});

describe('profession items and statuses', () => {
  it('a guardian joins the watch with their own shield, which the bank does not give', () => {
    let plan = {
      version: 1, town: town({ day: 5 }), citizens: [cit({ id: 'g', profession: 'guardian' }), cit({ id: 'a' })],
      bank: {}, stock: {}, watch: [], season: { g: [6] }, draw: {},
    } as unknown as Plan;
    plan = reducer(plan, { type: 'addWatcher', citizenId: 'g' });
    plan = reducer(plan, { type: 'addWatcher', citizenId: 'a' });
    expect(plan.watch).toEqual([{ citizenId: 'g', items: { 'shield_#00': 1 } }, { citizenId: 'a', items: {} }]);
    expect(plan.draw).toEqual({}); // nothing drawn for it
    expect(planForDay(plan, 5).watch[0].items).toEqual({ 'shield_#00': 1 });
    // never in the bank, never to someone else, one only
    expect(reducer(plan, { type: 'setBank', itemId: 'shield_#00', count: 2 })).toBe(plan);
    const give = (to: string) => reducer(plan, { type: 'moveItem', itemId: 'shield_#00', from: { kind: 'bank' }, to: { kind: 'watcher', citizenId: to } });
    expect(give('a')).toBe(plan);
    expect(give('g')).toBe(plan);
    expect(reducer(plan, { type: 'moveItem', itemId: 'shield_#00', from: { kind: 'watcher', citizenId: 'g' }, to: { kind: 'watcher', citizenId: 'a' } })).toBe(plan);
    // taken off, it stays home; given back from the survival block
    plan = reducer(plan, { type: 'moveItem', itemId: 'shield_#00', from: { kind: 'watcher', citizenId: 'g' }, to: { kind: 'bank' } });
    expect(plan.watch[0].items).toEqual({});
    expect(plan.bank).toEqual({});
    plan = give('g');
    expect(plan.watch[0].items).toEqual({ 'shield_#00': 1 });
    // older files and the game: no shield in the bank
    expect(normalizeFile({ ...plan, bank: { 'shield_#00': 3, 'coffee_#00': 1 } })!.base.bank).toEqual({ 'coffee_#00': 1 });
    // a later day: a planned guardian starts with their shield too
    expect(planForDay(plan, 6).watch).toEqual([{ citizenId: 'g', items: { 'shield_#00': 1 } }]);
  });

  it('only a tamer gets the guard dog, never both dogs at once', () => {
    let plan = {
      version: 1, town: town({ day: 5 }), citizens: [cit({ id: 't', profession: 'tamer' }), cit({ id: 'a' })],
      bank: {}, stock: {}, watch: [], season: { t: [6], a: [6] },
    } as unknown as Plan;
    expect(statusRefusal([], 'tamer_guard_1', 'basic')).toBe('refuse_tamer');
    expect(statusRefusal([], 'tamer_guard_2', 'tamer')).toBeNull();
    plan = reducer(plan, { type: 'addStatus', citizenId: 'a', status: 'tamer_guard_1' });
    expect(plan.citizens[1].statuses).toEqual([]);
    plan = reducer(plan, { type: 'addStatus', citizenId: 't', status: 'tamer_guard_1' });
    plan = reducer(plan, { type: 'addStatus', citizenId: 't', status: 'tamer_guard_2' });
    expect(plan.citizens[0].statuses).toEqual(['tamer_guard_2']);
    // planned on a later day
    plan = reducer(plan, { type: 'onDay', day: 6, action: { type: 'addStatus', citizenId: 'a', status: 'tamer_guard_2' } });
    expect(plan.dayStatus?.[6]?.a).toBeUndefined();
    plan = reducer(plan, { type: 'onDay', day: 6, action: { type: 'addStatus', citizenId: 't', status: 'tamer_guard_1' } });
    plan = reducer(plan, { type: 'onDay', day: 6, action: { type: 'addStatus', citizenId: 't', status: 'tamer_guard_2' } });
    expect(plan.dayStatus?.[6]?.t).toEqual(['tamer_guard_2']);
  });
});

describe('simple mode: no draws', () => {
  const start = fileOf({
    version: 1, town: town(), citizens: [cit({ id: 'a' })], season: {}, stock: {}, bank: { 'coffee_#00': 3 },
    watch: [{ citizenId: 'a', items: {} }],
  });
  const run = (...as: Parameters<typeof fileReducer>[1][]) => as.reduce((f, a) => undrawn(fileReducer(f, a)), undrawn(start));
  const give = { type: 'moveItem', itemId: 'coffee_#00', from: { kind: 'bank' }, to: { kind: 'watcher', citizenId: 'a' } } as const;
  const back = { type: 'moveItem', itemId: 'coffee_#00', from: { kind: 'watcher', citizenId: 'a' }, to: { kind: 'bank' } } as const;

  it('tonight takes what the watchers carry; the rest of the bank stays free', () => {
    const v = planForDay(composePlan(run(give)), 9);
    expect(v.watch[0].items).toEqual({ 'coffee_#00': 1 });
    expect(v.bank).toEqual({ 'coffee_#00': 1 });
    expect(v.view!.reserve).toEqual({ 'coffee_#00': 2 });
  });

  it('an item given back is free again (nothing left drawn)', () => {
    const f = run(give, give, back);
    expect(f.plans[0].own.draw).toBeUndefined();
    const v = planForDay(composePlan(f), 9);
    expect(v.bank).toEqual({ 'coffee_#00': 1 });
    expect(v.view!.reserve).toEqual({ 'coffee_#00': 2 });
    expect(planForDay(composePlan(run(give, back)), 9).view!.reserve).toEqual({ 'coffee_#00': 3 });
  });
});
