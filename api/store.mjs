// What the API keeps, and an in-memory version of it for the dev server and the tests.
// The DynamoDB version is in store-dynamo.mjs (same methods). Never put a player's MyHordes key in here.

export class Conflict extends Error {
  /** @param {{ file: string, rev: number, liveAt?: number } | null} current */
  constructor(current) {
    super('rev conflict');
    this.current = current;
  }
}

/**
 * @typedef {{ name?: string, avatar?: string | null, settings?: object, live?: object | null, liveAt?: number }} Profile
 * @typedef {{ key: string, name: string, day: number, updatedAt: number }} TownInfo
 * @typedef {TownInfo & { file: string, rev: number, liveAt?: number }} TownItem
 * @typedef {{
 *   getSession(token: string): Promise<{ userId: number } | null>,
 *   putSession(token: string, userId: number, expires: number): Promise<void>,
 *   deleteSession(token: string): Promise<void>,
 *   getProfile(userId: number): Promise<Profile | null>,
 *   updateProfile(userId: number, patch: Profile): Promise<void>,
 *   listTowns(userId: number): Promise<TownInfo[]>,
 *   getTown(userId: number, key: string): Promise<TownItem | null>,
 *   putTown(userId: number, key: string, item: { file: string, name: string, day: number, liveAt: number }, rev: number): Promise<number>,
 *   getCatalog(name: string): Promise<any | null>,
 *   putCatalog(name: string, data: any, expires: number): Promise<void>,
 * }} Store
 */

/** @returns {Store} */
export function createMemoryStore(now = () => Date.now()) {
  const sessions = new Map();
  const profiles = new Map();
  const towns = new Map(); // `${userId}/${key}` -> TownItem
  const catalogs = new Map();
  const alive = (x) => x && x.expires * 1000 > now();
  return {
    async getSession(token) { const s = sessions.get(token); return alive(s) ? { userId: s.userId } : null; },
    async putSession(token, userId, expires) { sessions.set(token, { userId, expires }); },
    async deleteSession(token) { sessions.delete(token); },
    async getProfile(userId) { const p = profiles.get(userId); return p ? structuredClone(p) : null; },
    async updateProfile(userId, patch) { profiles.set(userId, { ...profiles.get(userId), ...structuredClone(patch) }); },
    async listTowns(userId) {
      return [...towns.entries()].filter(([k]) => k.startsWith(`${userId}/`))
        .map(([, { key, name, day, updatedAt }]) => ({ key, name, day, updatedAt }));
    },
    async getTown(userId, key) { const t = towns.get(`${userId}/${key}`); return t ? { ...t } : null; },
    async putTown(userId, key, item, rev) {
      const cur = towns.get(`${userId}/${key}`);
      if ((cur?.rev ?? 0) !== rev) throw new Conflict(cur ? { file: cur.file, rev: cur.rev, liveAt: cur.liveAt } : null);
      towns.set(`${userId}/${key}`, { key, ...item, rev: rev + 1, updatedAt: now() });
      return rev + 1;
    },
    async getCatalog(name) { const c = catalogs.get(name); return alive(c) ? c.data : null; },
    async putCatalog(name, data, expires) { catalogs.set(name, { data, expires }); },
  };
}
