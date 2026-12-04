// MyHordes external JSON API client. The player's key is a parameter of each call and is never kept:
// MyHordes forbids external apps to store it.

export class MyHordesError extends Error {
  /** @param {string} code e.g. invalid_userkey, nightly_attack, rate_limit_reached, http_502 */
  constructor(code) {
    super(`MyHordes API: ${code}`);
    this.code = code;
  }
}

/**
 * Calls /api/x/json/{type}. Keys go in a POST body so they never end up in a URL or a log.
 * @param {{ base: string, appkey: string, fetch?: typeof fetch }} cfg
 * @param {string} type
 * @param {string} userkey
 * @param {Record<string, string>} params
 */
export async function callApi(cfg, type, userkey, params = {}) {
  const body = new URLSearchParams({ appkey: cfg.appkey, userkey, ...params });
  const res = await (cfg.fetch ?? fetch)(`${cfg.base}/api/x/json/${type}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body,
  });
  const text = await res.text();
  const data = parseLoose(text);
  if (data === undefined) {
    // what came back instead of JSON, for the logs only (keys masked, in case the page echoes them)
    const sample = text.slice(0, 600).split(userkey).join('<userkey>').split(cfg.appkey).join('<appkey>');
    console.warn(`MyHordes ${type}: HTTP ${res.status}, ${res.headers.get('content-type')}, not JSON: ${JSON.stringify(sample)}`);
    throw new MyHordesError(`bad_json_${type}`);
  }
  if (data && typeof data === 'object' && typeof data.error === 'string') throw new MyHordesError(data.error);
  if (!res.ok) throw new MyHordesError(`http_${res.status}`);
  return data;
}

/**
 * JSON, or JSON after some text (a PHP notice printed before the answer, for example). undefined if none.
 * @param {string} text
 */
export function parseLoose(text) {
  try {
    return JSON.parse(text);
  } catch { /* try past a prefix */ }
  for (const start of ['{"', '[']) {
    const i = text.indexOf(start);
    if (i <= 0) continue;
    try {
      return JSON.parse(text.slice(i));
    } catch { /* next */ }
  }
  return undefined;
}

/** What GalaWatch reads about the player and their town, in one `me` call. */
export const ME_FIELDS =
  'id,name,avatar,map.fields(id,days,city.fields(name,type,hard,chaos,devast,door,' +
  'defense.fields(total,watchmen,temp),estimations.fields(min,max,maxed),estimationsNext.fields(min,max,maxed),' +
  'bank.fields(uid,count,broken),buildings.fields(id,hasLevels)),' +
  'citizens.fields(id,name,job.fields(uid),out,hero))';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const est = (e) => (e && Number.isFinite(Number(e.min)) && Number.isFinite(Number(e.max))
  ? { min: num(e.min), max: num(e.max), maxed: !!e.maxed } : null);

/**
 * The part of a `me` answer GalaWatch keeps: no key, no free text other than names.
 * @param {any} me
 * @param {Map<number, string>} buildingNames prototype DB id -> fixture name (small_armor_#00…)
 */
export function snapshotOf(me, buildingNames) {
  const map = me?.map;
  if (!map || typeof map !== 'object' || !map.id) return null;
  if (map.error) return { mapId: num(map.id), error: String(map.error) };
  const city = map.city ?? {};
  const def = city.defense ?? {};
  return {
    mapId: num(map.id),
    day: num(map.days) || 1,
    town: {
      name: String(city.name ?? ''),
      type: String(city.type ?? ''),
      hard: !!city.hard,
      chaos: !!city.chaos,
      devast: !!city.devast,
      door: !!city.door,
    },
    defense: { total: num(def.total), watchmen: num(def.watchmen), temp: num(def.temp) },
    estimations: est(city.estimations),
    estimationsNext: est(city.estimationsNext),
    bank: (Array.isArray(city.bank) ? city.bank : [])
      .filter((b) => typeof b?.uuid === 'string')
      .map((b) => ({ id: b.uuid, count: num(b.count), broken: !!b.broken })),
    buildings: (Array.isArray(city.buildings) ? city.buildings : [])
      .filter((b) => buildingNames.has(num(b?.id)))
      .map((b) => ({ id: buildingNames.get(num(b.id)), level: num(b.hasLevels) })),
    citizens: (Array.isArray(map.citizens) ? map.citizens : [])
      .filter((c) => c && c.id)
      .map((c) => ({ id: num(c.id), name: String(c.name ?? '?'), job: String(c.job?.uid ?? 'basic'), out: !!c.out, hero: !!c.hero })),
  };
}

/** Building ids of the town that the catalog doesn't know (the catalog needs a refresh). */
export const unknownBuildings = (me, buildingNames) =>
  (Array.isArray(me?.map?.city?.buildings) ? me.map.city.buildings : []).some((b) => !buildingNames.has(num(b?.id)));

/** `/api/x/json/buildings` is keyed by fixture name: turn it into DB id -> name. */
export const catalogOf = (buildings) =>
  Object.fromEntries(Object.entries(buildings ?? {}).filter(([, b]) => b && b.id).map(([name, b]) => [num(b.id), name]));
