// GalaWatch API, as a Lambda Function URL handler (payload format 2.0). CloudFront sends /api/* here.
//
// MyHordes forbids external apps to keep a player's key, so the key only lives inside POST /api/login:
// it is checked, used to read the player's town, and dropped. What is kept is a snapshot of the town.
// To refresh it, the player opens GalaWatch from MyHordes again.
import { randomBytes } from 'node:crypto';
import { callApi, catalogOf, ME_FIELDS, MyHordesError, snapshotOf, unknownBuildings } from './myhordes.mjs';
import { Conflict } from './store.mjs';

const COOKIE = 'gw_session';
const SESSION_DAYS = 30;
const CATALOG_HOURS = 24;
const MAX_FILE = 350_000; // DynamoDB items stop at 400 KB
// a MyHordes map id or `free` (hand-made town); `s` first: the same town in simple mode (its own data)
const TOWN_KEY = /^s?(\d{1,12}|free)$/;

/**
 * @param {{
 *   store: import('./store.mjs').Store,
 *   appkey: () => Promise<string>,
 *   myhordes?: string,
 *   originSecret?: string,
 *   origins: string[],
 *   fetch?: typeof fetch,
 *   now?: () => number,
 * }} cfg
 */
export function createHandler(cfg) {
  const now = cfg.now ?? (() => Date.now());
  const base = cfg.myhordes ?? 'https://myhordes.eu';

  const json = (statusCode, body, extra = {}) => ({
    statusCode,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    body: JSON.stringify(body),
    ...extra,
  });
  const redirect = (location, cookies = []) => ({
    statusCode: 303, headers: { location, 'cache-control': 'no-store' }, cookies, body: '',
  });
  const cookie = (value, maxAge) =>
    `${COOKIE}=${value}; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

  const bodyOf = (event) => {
    if (!event.body) return '';
    return event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  };
  const tokenOf = (event) => {
    const all = [...(event.cookies ?? []), ...String(event.headers?.cookie ?? '').split(';')];
    for (const c of all) {
      const [k, v] = c.trim().split('=');
      if (k === COOKIE && /^[A-Za-z0-9_-]{20,}$/.test(v ?? '')) return v;
    }
    return null;
  };
  const sessionOf = async (event) => {
    const token = tokenOf(event);
    return token ? cfg.store.getSession(token) : null;
  };

  /** Building DB id -> fixture name, cached for a day (it only changes with a game update). */
  async function buildingNames(api, key, refresh) {
    let cat = refresh ? null : await cfg.store.getCatalog('buildings');
    if (!cat) {
      cat = catalogOf(await callApi(api, 'buildings', key, { fields: 'id' }));
      await cfg.store.putCatalog('buildings', cat, Math.floor(now() / 1000) + CATALOG_HOURS * 3600);
    }
    return new Map(Object.entries(cat).map(([id, name]) => [Number(id), String(name)]));
  }

  async function login(event) {
    const key = new URLSearchParams(bodyOf(event)).get('key')?.trim() ?? '';
    if (!/^[A-Za-z0-9]{16,64}$/.test(key)) return redirect('/?login=invalid_userkey');
    try {
      const api = { base, appkey: await cfg.appkey(), fetch: cfg.fetch };
      const me = await callApi(api, 'me', key, { fields: ME_FIELDS });
      const userId = Number(me?.id);
      if (!Number.isInteger(userId) || userId <= 0) return redirect('/?login=invalid_userkey');
      let names = await buildingNames(api, key, false);
      if (unknownBuildings(me, names)) names = await buildingNames(api, key, true);
      await cfg.store.updateProfile(userId, {
        name: String(me.name ?? ''),
        avatar: typeof me.avatar === 'string' ? me.avatar : null,
        live: snapshotOf(me, names),
        liveAt: now(),
      });
      const token = randomBytes(32).toString('base64url');
      const days = SESSION_DAYS * 24 * 3600;
      await cfg.store.putSession(token, userId, Math.floor(now() / 1000) + days);
      return redirect('/', [cookie(token, days)]);
    } catch (e) {
      if (e instanceof MyHordesError) {
        console.warn(`login refused: ${e.code}`);
        return redirect(`/?login=${encodeURIComponent(e.code)}`);
      }
      throw e;
    }
  }

  async function logout(event) {
    const token = tokenOf(event);
    if (token) await cfg.store.deleteSession(token);
    return json(200, { ok: true }, { cookies: [cookie('', 0)] });
  }

  async function me(event) {
    const s = await sessionOf(event);
    const p = s && (await cfg.store.getProfile(s.userId));
    if (!s || !p) return json(200, { user: null });
    return json(200, {
      user: { id: s.userId, name: p.name ?? '', avatar: p.avatar ?? null },
      settings: p.settings ?? {},
      towns: await cfg.store.listTowns(s.userId),
      live: p.live ?? null,
      liveAt: p.liveAt ?? null,
    });
  }

  async function settings(event, userId) {
    const o = parse(bodyOf(event));
    if (!o) return json(400, { error: 'bad_json' });
    const out = {};
    if (o.lang === 'fr' || o.lang === 'en') out.lang = o.lang;
    if (o.mode === 'simple' || o.mode === 'advanced') out.mode = o.mode;
    if (o.fold && typeof o.fold === 'object') {
      out.fold = Object.fromEntries(Object.entries(o.fold)
        .filter(([k, v]) => /^[\w.-]{1,40}$/.test(k) && typeof v === 'boolean').slice(0, 50));
    }
    const cur = (await cfg.store.getProfile(userId))?.settings ?? {};
    await cfg.store.updateProfile(userId, { settings: { ...cur, ...out } });
    return json(200, { ok: true });
  }

  async function town(event, userId, key, method) {
    if (method === 'GET') {
      const t = await cfg.store.getTown(userId, key);
      return t ? json(200, { file: JSON.parse(t.file), rev: t.rev, liveAt: t.liveAt ?? 0 }) : json(404, { error: 'not_found' });
    }
    const raw = bodyOf(event);
    if (raw.length > MAX_FILE) return json(413, { error: 'too_large' });
    const o = parse(raw);
    if (!o || !o.file || typeof o.file !== 'object' || !Number.isInteger(o.rev) || o.rev < 0) return json(400, { error: 'bad_body' });
    try {
      const rev = await cfg.store.putTown(userId, key, {
        file: JSON.stringify(o.file),
        name: String(o.name ?? '').slice(0, 100),
        day: Number.isFinite(Number(o.day)) ? Number(o.day) : 1,
        // the MyHordes snapshot (liveAt of /api/me) last merged into this town
        liveAt: Number.isFinite(Number(o.liveAt)) ? Number(o.liveAt) : 0,
      }, o.rev);
      return json(200, { rev });
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      return json(409, { error: 'conflict', current: e.current && { file: JSON.parse(e.current.file), rev: e.current.rev, liveAt: e.current.liveAt ?? 0 } });
    }
  }

  return async function handler(event) {
    try {
      const headers = event.headers ?? {};
      if (cfg.originSecret && headers['x-origin-verify'] !== cfg.originSecret) return json(403, { error: 'forbidden' });
      const method = event.requestContext?.http?.method ?? 'GET';
      const path = (event.rawPath ?? '/').replace(/\/+$/, '');

      if (path === '/api/login' && method === 'POST') return await login(event);
      if (path === '/api/me' && method === 'GET') return await me(event);

      // everything else changes or reads private data: same-site callers only
      if (method !== 'GET' && !cfg.origins.includes(headers.origin ?? '')) return json(403, { error: 'bad_origin' });
      if (path === '/api/logout' && method === 'POST') return await logout(event);

      const s = await sessionOf(event);
      if (!s) return json(401, { error: 'login' });
      if (path === '/api/settings' && method === 'PUT') return await settings(event, s.userId);
      const m = path.match(/^\/api\/towns\/([^/]+)$/);
      if (m && TOWN_KEY.test(m[1]) && (method === 'GET' || method === 'PUT')) return await town(event, s.userId, m[1], method);
      return json(404, { error: 'not_found' });
    } catch (e) {
      console.error(e instanceof Error ? e.stack : e);
      return json(500, { error: 'server' });
    }
  };
}

function parse(s) {
  try {
    const o = JSON.parse(s);
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}
