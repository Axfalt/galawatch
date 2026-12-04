import type { Citizen, Plan } from './engine/types';

const c = (id: string, profession: string, pastWatches: number, statuses: string[] = [], o: Partial<Citizen> = {}): Citizen => ({
  id, name: id[0].toUpperCase() + id.slice(1), profession, pastWatches, baths: 0, statuses, strategy: -1, enduring: -1,
  proLegacy: false, ghoul: false, away: false, slots: 4, ...o,
});

/** Example town shown on the first visit. */
export function demoPlan(): Plan {
  return {
    version: 1,
    town: {
      name: 'Les Dunes Hurlantes', day: 9, type: 'normal', attackMin: 540, attackMax: 590, townDef: 330,
      roundPath: 1, adjust: 0, armory: true, ikea: true, petShop: true, gutters: false, grinder: false,
      guardroom: false, sprinkler: false, gasGun: false, trebuchet: false,
    },
    citizens: [
      c('brakmar', 'guardian', 1, [], { strategy: 0 }),
      c('lila', 'collec', 0),
      c('totor', 'tech', 1, ['drunk']),
      c('mamie', 'basic', 4, ['hungover']),
      c('kipik', 'hunter', 2, ['wound1']),
      c('spectre', 'shaman', 0, ['terror']),
      c('nounours', 'tamer', 2, ['tamer_guard_1']),
      c('gribouille', 'survivalist', 3),
      c('pepin', 'basic', 0, ['drugged']),
      c('zaza', 'collec', 5),
      c('fifou', 'hunter', 1, ['thirst1']),
      c('rascasse', 'basic', 2, [], { away: true }),
    ],
    watch: [
      { citizenId: 'brakmar', items: { 'shield_#00': 1 } },
      { citizenId: 'lila', items: { 'bed_#00': 1 } },
      { citizenId: 'totor', items: { 'chainsaw_#00': 1, 'coffee_#00': 2 } },
      { citizenId: 'nounours', items: { 'pet_dog_#00': 1 } },
      { citizenId: 'pepin', items: { 'distri_#00': 1 } },
    ],
    bank: {
      'bed_#00': 2, 'distri_#00': 1, 'chair_#00': 1, 'pet_dog_#00': 1, 'tekel_#00': 1, 'chainsaw_#00': 1,
      'cutcut_#00': 2, 'knife_#00': 1, 'grenade_#00': 3, 'claymo_#00': 1, 'car_door_#00': 1, 'taser_#00': 2,
      'coffee_#00': 4, 'shield_#00': 1, 'watergun_3_#00': 2,
    },
    season: { lila: [10, 12], gribouille: [10], fifou: [11] },
    stock: { 'pile_#00': 2, 'water_#00': 6, alcohol: 3, drugs: 2, steak: 1 },
  };
}
