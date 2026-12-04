export type TownType = 'normal' | 'small' | 'panda';

export interface Town {
  name: string;
  day: number;
  type: TownType;
  attackMin: number;
  attackMax: number;
  /** town defense shown in the game (without the watch) */
  townDef: number;
  /** defense from the items thrown in the dump tonight (temporary: that night only) */
  dump?: number;
  /** how later days' attack is taken when it is not typed (default: the game's maximum) */
  unknownAttack?: UnknownAttack;
  /** Battlements level, -1 = not built (no watch at all) */
  roundPath: number;
  /** Defensive Adjustment level, -1 = not built */
  adjust: number;
  armory: boolean;
  ikea: boolean;
  petShop: boolean;
  gutters: boolean;
  grinder: boolean;
  guardroom: boolean;
  sprinkler: boolean;
  gasGun: boolean;
  trebuchet: boolean;
}

export interface UnknownAttack {
  mode: 'max' | 'mean' | 'median';
  /** ± % around the mean / the median (each its own) */
  meanMargin: number;
  medianMargin: number;
}

export interface Citizen {
  id: string;
  name: string;
  profession: string;
  /** number of watches already done in this town (before tonight) */
  pastWatches: number;
  /** baths taken (Pool) */
  baths: number;
  statuses: string[];
  /** Strategy hero skill level, -1 = none. 0: +10 def, 2: pro watchman, 3: +2 % survival */
  strategy: number;
  /** Eifer (enduring) hero skill level, -1 = none. 0..3 = E1..E4: +1 / +2 / +2 / +3 rucksack slots */
  enduring: number;
  /** legacy "Profiwächter" skill */
  proLegacy: boolean;
  ghoul: boolean;
  /** citizen is outside town tonight (cannot watch) */
  away: boolean;
  /** free rucksack slots: 4, +1 bag, +2 big bag or cart, +1 pocket belt (the bag itself takes a slot) */
  slots: number;
}

export interface Watcher {
  citizenId: string;
  /** item id -> count */
  items: Record<string, number>;
}

export interface Plan {
  version: 1;
  town: Town;
  citizens: Citizen[];
  watch: Watcher[];
  /** item id -> count available in the bank (before assignment) */
  bank: Record<string, number>;
  /** citizen id -> planned watch days (future days, absolute day numbers) */
  season: Record<string, number[]>;
  /** days shown in the season plan (absolute day numbers); defaults to the next 7 days */
  seasonRange?: { from: number; to: number };
  /** reload resources in the bank (battery, water…): resource id -> count */
  stock?: Record<string, number>;
  /** future days (key = day number): watcher order and the items they carry; who watches is plan.season */
  dayWatch?: Record<string, Watcher[]>;
  /**
   * Alternative versions of a day's watch (key = day number). The active one lives in watch / season+dayWatch
   * (its `watch` here is stale); the others are kept here until switched to.
   */
  scenarios?: Record<string, ScenarioSet>;
  /** later days (key = day number): attack estimate and town defense typed in the watch plan */
  dayTown?: Record<string, DayTown>;
  /** later days (key = day number): survival statuses planned per citizen (drunk, guard dog…) */
  dayStatus?: Record<string, Record<string, string[]>>;
  /** buildings / levels planned (see BUILD_STEPS key) → the day from which they count (that night's watch) */
  builds?: Record<string, number>;
}

export interface Scenario {
  name: string;
  watch: Watcher[];
}
export interface ScenarioSet {
  active: number;
  list: Scenario[];
}

export interface DayTown {
  attackMin?: number;
  attackMax?: number;
  townDef?: number;
  /** dump defense that night (not carried over) */
  dump?: number;
}

/** What each plan de veille keeps for itself; everything else of the town is shared by all its plans. */
export interface OwnPart {
  watch: Watcher[];
  season: Record<string, number[]>;
  dayWatch: Record<string, Watcher[]>;
  scenarios: Record<string, ScenarioSet>;
  dayStatus: Record<string, Record<string, string[]>>;
  builds: Record<string, number>;
  /** tonight's statuses, per citizen */
  statuses: Record<string, string[]>;
}

export interface PlanVersion {
  name: string;
  own: OwnPart;
}

/**
 * A town with several plans de veille: the shared setting (town, citizens, bank, stock, attack per day…) in `base`,
 * each plan's own choices in `plans`. The app works on the active plan composed with the base.
 */
export interface TownFile {
  version: 2;
  base: Plan;
  plans: PlanVersion[];
  active: number;
}
