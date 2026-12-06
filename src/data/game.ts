// Typed access to the data extracted from the MyHordes code (see scripts/extract.mjs).
import raw from './game.json';

export type Lang = 'fr' | 'en';
export type Label = { de: string; fr: string; en: string };
/** worn: emptied for good (nothing reloads it), it turns into its worn version (`reload.empty`): burnt torch, bone… */
export type Fate = 'intact' | 'used' | 'broken' | 'emptied' | 'worn';
export type CatProp = 'nw_ikea' | 'nw_armory' | 'nw_trebuchet' | 'nw_shooting';

export interface ItemProto {
  id: string;
  icon: string;
  label: Label;
  /** watch defense before building bonuses */
  def: number;
  /** death-chance reduction in % (negative = more risk) */
  survival: number;
  heavy: boolean;
  cats: CatProp[];
  /** survival effect adds up per copy */
  stack: boolean;
  /** profession starting item: counts even without the Armory */
  essential: boolean;
  /** what the watch does to it when zombies get past the walls */
  fate: Fate;
  category: string;
  hasIcon: boolean;
  /** emptied / worn items: the empty (worn) version and what reloads it (one unit per reload; none for worn items) */
  reload?: { empty: string; emptyLabel?: Label; uses?: string; into?: string };
  /** extends the rucksack: kind (1 bag, 2 belt; one of each per citizen) and slots added (the item takes one) */
  bag?: { type: number; slots: number };
}

/**
 * Stock kept as a plain count: reload resources (battery, water ration…) and merged watch boosts
 * (alcohol, drugs without addiction) whose `members` are the game items counted together.
 */
export interface ResourceProto {
  id: string;
  kind: 'reload' | 'boost';
  icon: string;
  label: Label;
  /** boosts: the status a watcher gets from it (drunk, drugged) */
  status?: string;
  members?: { id: string; label: Label }[];
}

export interface StatusProto {
  id: string;
  label: Label;
  def: number;
  /** death-chance penalty in % */
  death: number;
}

export interface ProfessionProto {
  id: string;
  hero: boolean;
  icon: string;
  label: Label;
  items: string[];
}

export interface BuildingProto {
  id: string;
  icon: string;
  label: Label;
}

interface GameData {
  fatigue: { normal: number[]; pro: number[] };
  items: ItemProto[];
  resources: ResourceProto[];
  statuses: StatusProto[];
  professions: ProfessionProto[];
  buildings: BuildingProto[];
}

export const GAME = raw as unknown as GameData;

const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
export const ITEMS = byId(GAME.items);
export const RESOURCES = byId(GAME.resources);
export const RELOADS = GAME.resources.filter((r) => r.kind === 'reload');
export const BOOSTS = GAME.resources.filter((r) => r.kind === 'boost');
export const STATUSES = byId(GAME.statuses);
export const PROFESSIONS = byId(GAME.professions);
export const BUILDINGS = byId(GAME.buildings);

/**
 * Empty version of a weapon that a resource reloads (taser off, empty water pistol…), keyed by the game's id. Reloaded
 * (one unit of `uses`), it becomes `weapon`. `item`: the empty version is a watch item of its own (bedside lamp off),
 * counted in the bank; the others are counted in the stock. `icon`: the loaded weapon's (shown greyed) unless `item`.
 */
export interface EmptyProto { id: string; weapon: string; uses: string; label: Label; icon: string; item: boolean }
export const EMPTIES = new Map<string, EmptyProto>();
for (const it of GAME.items) {
  const r = it.reload;
  if (it.fate !== 'emptied' || !r?.uses || EMPTIES.has(r.empty)) continue;
  const weapon = ITEMS.get(r.into ?? it.id) ?? it;
  const own = ITEMS.get(r.empty);
  EMPTIES.set(r.empty, { id: r.empty, weapon: weapon.id, uses: r.uses, label: r.emptyLabel ?? weapon.label, icon: (own ?? weapon).icon, item: !!own });
}
/** Empty versions counted in the stock (not watch items of their own). */
export const isStockEmpty = (id: string) => EMPTIES.has(id) && !EMPTIES.get(id)!.item;

export const COUNSEL_ID = 'chkspk_#00';

const BASE = import.meta.env?.BASE_URL ?? '/';
export const img = {
  item: (it: { icon: string }) => `${BASE}game/item/${it.icon}.gif`,
  status: (id: string) => `${BASE}game/status/${id}.gif`,
  profession: (id: string) => `${BASE}game/professions/${PROFESSIONS.get(id)?.icon ?? 'basic'}.gif`,
  building: (id: string) => `${BASE}game/building/${BUILDINGS.get(id)?.icon ?? 'small_armor'}.gif`,
  icon: (name: string) => `${BASE}game/icons/${name}.gif`,
  ui: (name: string) => `${BASE}game/ui/${name}`,
};
