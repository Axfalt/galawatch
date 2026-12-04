// Interface settings (language, folded blocks): kept in the browser, and in the player's account when logged in.
import type { Lang } from './data/game';

export interface Settings {
  lang?: Lang;
  fold?: Record<string, boolean>;
}

const LANG_KEY = 'galawatch.lang';
const FOLD_KEY = (k: string) => `galawatch.fold.${k}`;

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage disabled */ } };

let remote: ((s: Settings) => void) | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let fold: Record<string, boolean> = {};

/** Logged in: the account's settings win over the browser's, and every change is sent back (debounced). */
export function connectSettings(account: Settings, send: (s: Settings) => void) {
  if (account.lang) set(LANG_KEY, account.lang);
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
  timer = setTimeout(() => send({ lang, fold, ...patch }), 1000);
}

export const readLang = (): Lang => (get(LANG_KEY) === 'en' ? 'en' : 'fr');
export function writeLang(lang: Lang) {
  if (get(LANG_KEY) === lang) return;
  set(LANG_KEY, lang);
  push({ lang });
}

export function readFold(key: string, dflt: boolean) {
  const s = get(FOLD_KEY(key));
  return s === null ? dflt : s === '1';
}
export function writeFold(key: string, open: boolean) {
  set(FOLD_KEY(key), open ? '1' : '0');
  fold = { ...fold, [key]: open };
  push({});
}
