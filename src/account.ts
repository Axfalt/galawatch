// The player's MyHordes account on GalaWatch's server (api/handler.mjs): who is logged in, their towns, and the
// town being planned, loaded from and saved to the server.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TownFile } from './engine/types';
import { applyLive, type LiveTown } from './live';
import { emptyPlan, fileOf, loadLocal, normalizeFile, storeKey } from './state';
import type { Mode, Settings } from './settings';

export const MYHORDES = 'https://myhordes.eu';
/**
 * GalaWatch's page on MyHordes: its "Ok" button posts the player's key to /api/login, and the player comes back
 * logged in (in a new tab). While the app is in test mode on MyHordes, this page only opens for its owner.
 */
export const MYHORDES_LOGIN = `${MYHORDES}/jx/disclaimer/45`;

export interface Account {
  user: { id: number; name: string; avatar: string | null };
  settings: Settings;
  towns: { key: string; name: string; day: number; updatedAt: number }[];
  /** the town as MyHordes reported it at the last login (the key itself is never kept) */
  live: LiveTown | null;
  liveAt: number | null;
}

const send = (path: string, method: string, body?: unknown, keepalive = false) => fetch(path, {
  method, credentials: 'same-origin', keepalive,
  headers: body === undefined ? undefined : { 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

/** null: logged out, or no API at all (static preview). */
export async function fetchAccount(): Promise<Account | null> {
  try {
    const r = await fetch('/api/me', { credentials: 'same-origin' });
    if (!r.ok || !r.headers.get('content-type')?.includes('json')) return null;
    const o = await r.json();
    return o?.user ? (o as Account) : null;
  } catch {
    return null;
  }
}

export const saveSettings = (s: Settings) => { send('/api/settings', 'PUT', s).catch(() => { /* next change retries */ }); };
export const logout = () => send('/api/logout', 'POST');

/** MyHordes avatars come as absolute URLs or paths on myhordes.eu. */
export const avatarUrl = (a: string | null) => (!a ? null : /^https:\/\//.test(a) ? a : a.startsWith('/') ? MYHORDES + a : null);

/** A town's key on the server: a MyHordes map id or `free`; in simple mode the same with `s` first (its own data). */
export const townKeyOf = (mode: Mode, base: string) => (mode === 'simple' ? `s${base}` : base);
export const baseKeyOf = (key: string) => key.replace(/^s/, '');
export const modeOfKey = (key: string): Mode => (key.startsWith('s') ? 'simple' : 'advanced');

/** The account's town for the MyHordes town the player is in now, else the hand-made one (in that mode). */
export const defaultTownKey = (a: Account, mode: Mode) => townKeyOf(mode, a.live && !a.live.error ? String(a.live.mapId) : 'free');

export type SaveStatus = 'saved' | 'saving' | 'error' | 'conflict';

interface Loaded { file: TownFile; rev: number; liveAt: number; saved: string }
type Cached = { rev: number; liveAt: number; file: unknown };

/**
 * Loads a town of the account (`key`: see townKeyOf). A town not saved yet starts from the
 * MyHordes snapshot (or, for `free`, from the town kept in this browser in that mode). A newer snapshot is merged in once.
 * Unsaved changes are kept in the browser until the server has them.
 */
export function useServerTown(account: Account, key: string, generation: number) {
  const cacheKey = `galawatch.unsaved.${account.user.id}.${key}`;
  const [loaded, setLoaded] = useState<Loaded | 'error' | null>(null);
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [conflict, setConflict] = useState<{ rev: number } | null>(null);
  // save state of the town loaded now: a new object per load, so a late save never mixes two towns
  const st = useRef<SaveState>(newSaveState(key, cacheKey));

  const flush = useCallback(async (s: SaveState, keepalive = false): Promise<void> => {
    const mine = () => s === st.current;
    const file = s.pending;
    if (!file || s.busy || s.conflict) return;
    const json = JSON.stringify(file);
    if (json === s.saved) { s.pending = null; if (mine()) setStatus('saved'); return; }
    s.busy = true;
    if (mine()) setStatus('saving');
    try {
      const body = { file, rev: s.rev, liveAt: s.liveAt, name: file.base.town.name, day: file.base.town.day };
      const r = await send(`/api/towns/${s.key}`, 'PUT', body, keepalive);
      if (r.status === 409) {
        const o = await r.json();
        s.conflict = true;
        if (mine()) { setConflict({ rev: o.current?.rev ?? 0 }); setStatus('conflict'); }
        return;
      }
      if (!r.ok) throw new Error(String(r.status));
      s.rev = (await r.json()).rev;
      s.saved = json;
      if (s.pending === file) {
        s.pending = null;
        try { localStorage.removeItem(s.cacheKey); } catch { /* ignore */ }
        if (mine()) setStatus('saved');
      }
    } catch {
      if (mine()) {
        setStatus('error');
        window.clearTimeout(s.timer);
        s.timer = window.setTimeout(() => flush(s), 10_000);
      }
      return;
    } finally {
      s.busy = false;
    }
    if (s.pending && s.pending !== file) return flush(s);
  }, []);

  useEffect(() => {
    let off = false;
    const s = newSaveState(key, cacheKey);
    st.current = s;
    setLoaded(null);
    setConflict(null);
    setStatus('saved');
    (async () => {
      let res: { file: unknown; rev: number; liveAt: number } | null = null;
      try {
        const r = await send(`/api/towns/${key}`, 'GET');
        if (r.ok) res = await r.json();
        else if (r.status !== 404) throw new Error(String(r.status));
      } catch {
        if (!off) setLoaded('error');
        return;
      }
      let cached: Cached | null = null;
      try { cached = JSON.parse(localStorage.getItem(cacheKey) ?? 'null'); } catch { /* ignore */ }
      const rev = res?.rev ?? 0;
      let liveAt = res?.liveAt ?? 0;
      const saved = res ? JSON.stringify(normalizeFile(res.file)) : '';
      // changes made here that never reached the server, on top of the same revision: keep them
      const unsaved = cached && cached.rev === rev ? normalizeFile(cached.file) : null;
      if (unsaved && cached) liveAt = Math.max(liveAt, cached.liveAt);
      let file = unsaved
        || (res && normalizeFile(res.file))
        || (baseKeyOf(key) === 'free' ? loadLocal(storeKey(modeOfKey(key))) : null)
        || fileOf(emptyPlan());
      const live = account.live;
      if (live && !live.error && String(live.mapId) === baseKeyOf(key) && (account.liveAt ?? 0) > liveAt) {
        file = applyLive(file, live, { simple: modeOfKey(key) === 'simple' });
        liveAt = account.liveAt ?? 0;
      }
      if (off) return;
      Object.assign(s, { rev, liveAt, saved });
      setLoaded({ file, rev, liveAt, saved });
    })();
    return () => {
      off = true;
      // leaving this town (other town, reload): send what is still waiting
      window.clearTimeout(s.timer);
      if (s.pending) void flush(s, true);
    };
  }, [account, key, generation, cacheKey, flush]);

  /** usePlan's `save`: debounced, the latest state wins; kept in the browser until the server has it. */
  const save = useCallback((file: TownFile) => {
    const s = st.current;
    if (!s.pending && JSON.stringify(file) === s.saved) return;
    s.pending = file;
    try { localStorage.setItem(s.cacheKey, JSON.stringify({ rev: s.rev, liveAt: s.liveAt, file })); } catch { /* ignore */ }
    if (s.conflict) return;
    setStatus('saving');
    window.clearTimeout(s.timer);
    s.timer = window.setTimeout(() => flush(s), 1500);
  }, [flush]);

  /** Conflict: keep this version (it replaces the other one). */
  const overwrite = useCallback(() => {
    const s = st.current;
    if (!conflict) return;
    s.rev = conflict.rev;
    s.conflict = false;
    setConflict(null);
    void flush(s);
  }, [conflict, flush]);

  // closing the page: last chance to send what is waiting
  useEffect(() => {
    const out = () => { if (st.current.pending) void flush(st.current, true); };
    window.addEventListener('pagehide', out);
    return () => window.removeEventListener('pagehide', out);
  }, [flush]);

  return { loaded, status, conflict: !!conflict, save, overwrite };
}

interface SaveState {
  key: string; cacheKey: string; rev: number; liveAt: number; saved: string;
  pending: TownFile | null; timer: number; busy: boolean; conflict: boolean;
}
const newSaveState = (key: string, cacheKey: string): SaveState =>
  ({ key, cacheKey, rev: 0, liveAt: 0, saved: '', pending: null, timer: 0, busy: false, conflict: false });
