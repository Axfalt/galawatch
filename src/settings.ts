// Interface settings (language, folded blocks): kept in the browser, and in the player's account when logged in.
import type { Lang } from './data/game';

/** Simple: tonight's watch only; advanced: the whole planner. Each mode keeps its own towns. */
export type Mode = 'simple' | 'advanced';

export interface Settings {
  lang?: Lang;
  mode?: Mode;
  fold?: Record<string, boolean>;
}

const LANG_KEY = 'galawatch.lang';
const MODE_KEY = 'galawatch.mode';
const FOLD_KEY = (k: string) => `galawatch.fold.${k}`;

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage disabled */ } };

let remote: ((s: Settings) => void) | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let fold: Record<string, boolean> = {};

/** Logged in: the account's settings win over the browser's, and every change is sent back (debounced). */
export function connectSettings(account: Settings, send: (s: Settings) => void) {
  if (account.lang) set(LANG_KEY, account.lang);
  if (account.mode) set(MODE_KEY, account.mode);
  fold = { ...(account.fold ?? {}) };
  for (const [k, v] of Object.entries(fold)) set(FOLD_KEY(k), v ? '1' : '0');
  remote = send;
}

export function disconnectSettings() {
  remote = null;
  clearTimeout(timer);
}

function push(patch: Settings) {
  if (!remote) return;
  const send = remote;
  clearTimeout(timer);
  const lang = readLang();
  const mode = readMode();
  timer = setTimeout(() => send({ lang, mode, fold, ...patch }), 1000);
}

export const readLang = (): Lang => (get(LANG_KEY) === 'en' ? 'en' : 'fr');
export function writeLang(lang: Lang) {
  if (get(LANG_KEY) === lang) return;
  set(LANG_KEY, lang);
  push({ lang });
}

/** A first visit opens the simple mode. */
export const readMode = (): Mode => (get(MODE_KEY) === 'advanced' ? 'advanced' : 'simple');
export function writeMode(mode: Mode) {
  if (get(MODE_KEY) === mode) return;
  set(MODE_KEY, mode);
  push({ mode });
}

/** How the watch plan orders its citizens: criteria in priority order (empty = the town's order). Browser only. */
export type CitizenSort = 'name' | 'survival' | 'job';
const SORT_KEY = 'galawatch.seasonSort';
const SORTS: CitizenSort[] = ['name', 'survival', 'job'];
export function readSeasonSort(): CitizenSort[] {
  try {
    const v = JSON.parse(get(SORT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((k, i): k is CitizenSort => SORTS.includes(k) && v.indexOf(k) === i) : [];
  } catch { return []; }
}
export const writeSeasonSort = (s: CitizenSort[]) => set(SORT_KEY, JSON.stringify(s));

/** What the watch plan's cells show: the death chance or the survival chance. Browser only. */
export type ChanceMode = 'death' | 'survival';
const CHANCE_KEY = 'galawatch.chance';
export const readChance = (): ChanceMode => (get(CHANCE_KEY) === 'survival' ? 'survival' : 'death');
export const writeChance = (m: ChanceMode) => set(CHANCE_KEY, m);

export function readFold(key: string, dflt: boolean) {
  const s = get(FOLD_KEY(key));
  return s === null ? dflt : s === '1';
}
export function writeFold(key: string, open: boolean) {
  set(FOLD_KEY(key), open ? '1' : '0');
  fold = { ...fold, [key]: open };
  push({});
}
