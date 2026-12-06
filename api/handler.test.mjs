import { describe, expect, it } from 'vitest';
import { createHandler } from './handler.mjs';
import { createMemoryStore } from './store.mjs';
import { parseLoose } from './myhordes.mjs';

const KEY = 'a'.repeat(32);
const SITE = 'https://galawatch.chaton.ninja';

const ME = {
  id: 42, name: 'Zed', avatar: 'avatar/42.png',
  map: {
    id: 9001, days: 7,
    city: {
      name: 'Gala', type: 'remote', hard: false, chaos: false, devast: false, door: false,
      defense: { total: 500, watchmen: 120, temp: 30 },
      estimations: { min: 400, max: 460, maxed: false },
      bank: [{ uid: 'water', uuid: 'water_#00', count: 12, broken: false }, { uid: 'chair', uuid: 'chair_basic_#00', count: 1, broken: true }],
      buildings: [{ id: 3, hasLevels: 0 }, { id: 7, hasLevels: 2 }],
    },
    citizens: [{ id: 42, name: 'Zed', job: { uid: 'shield' }, out: false, hero: true }],
  },
};

/** A fake MyHordes: records calls, answers `me` and `buildings`. */
function fakeMyHordes(over = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    const type = url.split('/').pop();
    const body = new URLSearchParams(init.body);
    calls.push({ type, body: Object.fromEntries(body) });
    const data = over[type] ?? { me: ME, buildings: { 'small_armor_#00': { id: 3 }, 'small_round_path_#00': { id: 7 } } }[type];
    return new Response(JSON.stringify(data), { status: 200 });
  };
  return { calls, fetch };
}

function setup(over) {
  const store = createMemoryStore();
  const mh = fakeMyHordes(over);
  const handler = createHandler({ store, appkey: async () => 'APPKEY', fetch: mh.fetch, originSecret: 's3cret', origins: [SITE] });
  const call = (method, path, { body, cookie, origin = SITE, secret = 's3cret', form } = {}) => handler({
    rawPath: path,
    headers: { 'x-origin-verify': secret, ...(origin ? { origin } : {}) },
    cookies: cookie ? [cookie] : [],
    requestContext: { http: { method } },
    body: form ? new URLSearchParams(form).toString() : body === undefined ? undefined : JSON.stringify(body),
  });
  const login = async () => {
    const r = await call('POST', '/api/login', { form: { key: KEY }, origin: 'https://myhordes.eu' });
    return r.cookies[0].split(';')[0];
  };
  return { store, mh, call, login };
}

describe('api', () => {
  it('refuses calls that did not come through CloudFront', async () => {
    const { call } = setup();
    expect((await call('GET', '/api/me', { secret: 'nope' })).statusCode).toBe(403);
  });

  it('logs in with the MyHordes key, keeps a town snapshot and never the key', async () => {
    const { call, login, store, mh } = setup();
    const cookie = await login();
    expect(cookie).toMatch(/^gw_session=[A-Za-z0-9_-]{40,}$/);
    expect(mh.calls.map((c) => c.type)).toEqual(['me', 'buildings']);
    expect(mh.calls[0].body).toMatchObject({ appkey: 'APPKEY', userkey: KEY });

    const me = JSON.parse((await call('GET', '/api/me', { cookie })).body);
    expect(me.user).toEqual({ id: 42, name: 'Zed', avatar: 'avatar/42.png' });
    expect(me.live).toMatchObject({
      mapId: 9001, day: 7, defense: { total: 500, watchmen: 120, temp: 30 }, estimations: { min: 400, max: 460 },
      bank: [{ id: 'water_#00', count: 12, broken: false }, { id: 'chair_basic_#00', count: 1, broken: true }],
      buildings: [{ id: 'small_armor_#00', level: 0 }, { id: 'small_round_path_#00', level: 2 }],
      citizens: [{ id: 42, name: 'Zed', job: 'shield', out: false, hero: true }],
    });
    expect(JSON.stringify(await store.getProfile(42))).not.toContain(KEY);
  });

  it('reuses the building catalog between logins', async () => {
    const { login, mh } = setup();
    await login();
    await login();
    expect(mh.calls.map((c) => c.type)).toEqual(['me', 'buildings', 'me']);
  });

  it('sends MyHordes errors back to the page', async () => {
    const { call } = setup({ me: { error: 'nightly_attack' } });
    const r = await call('POST', '/api/login', { form: { key: KEY } });
    expect(r.statusCode).toBe(303);
    expect(r.headers.location).toBe('/?login=nightly_attack');
    expect(r.cookies).toEqual([]);
  });

  it('says logged out without a session', async () => {
    const { call } = setup();
    expect(JSON.parse((await call('GET', '/api/me')).body)).toEqual({ user: null });
    expect((await call('GET', '/api/towns/9001')).statusCode).toBe(401);
  });

  it('saves towns with a revision and reports conflicts', async () => {
    const { call, login } = setup();
    const cookie = await login();
    expect((await call('GET', '/api/towns/9001', { cookie })).statusCode).toBe(404);
    const put = (rev, n) => call('PUT', '/api/towns/9001', { cookie, body: { file: { version: 2, n }, rev, name: 'Gala', day: 7 } });
    expect(JSON.parse((await put(0, 1)).body)).toEqual({ rev: 1 });
    expect(JSON.parse((await put(1, 2)).body)).toEqual({ rev: 2 });
    const stale = await put(1, 3);
    expect(stale.statusCode).toBe(409);
    expect(JSON.parse(stale.body).current).toEqual({ file: { version: 2, n: 2 }, rev: 2, liveAt: 0 });
    expect(JSON.parse((await call('GET', '/api/towns/9001', { cookie })).body)).toEqual({ file: { version: 2, n: 2 }, rev: 2, liveAt: 0 });
    const me = JSON.parse((await call('GET', '/api/me', { cookie })).body);
    expect(me.towns).toEqual([expect.objectContaining({ key: '9001', name: 'Gala', day: 7 })]);
  });

  it('keeps simple-mode towns apart', async () => {
    const { call, login } = setup();
    const cookie = await login();
    for (const key of ['s9001', 'sfree']) {
      const put = await call('PUT', `/api/towns/${key}`, { cookie, body: { file: { version: 2, key }, rev: 0, name: 'Gala', day: 7 } });
      expect(JSON.parse(put.body)).toEqual({ rev: 1 });
      expect(JSON.parse((await call('GET', `/api/towns/${key}`, { cookie })).body).file).toEqual({ version: 2, key });
    }
    expect((await call('GET', '/api/towns/9001', { cookie })).statusCode).toBe(404);
    expect((await call('GET', '/api/towns/x9001', { cookie })).statusCode).toBe(404);
    expect((await call('GET', '/api/towns/ss9001', { cookie })).statusCode).toBe(404);
  });

  it('refuses writes from other sites', async () => {
    const { call, login } = setup();
    const cookie = await login();
    const r = await call('PUT', '/api/towns/free', { cookie, origin: 'https://evil.example', body: { file: {}, rev: 0 } });
    expect(r.statusCode).toBe(403);
  });

  it('keeps only known settings', async () => {
    const { call, login } = setup();
    const cookie = await login();
    await call('PUT', '/api/settings', { cookie, body: { lang: 'en', fold: { cons: true, 'bad key!': true }, x: 1 } });
    await call('PUT', '/api/settings', { cookie, body: { lang: 'de', mode: 'simple' } });
    await call('PUT', '/api/settings', { cookie, body: { mode: 'other' } });
    expect(JSON.parse((await call('GET', '/api/me', { cookie })).body).settings).toEqual({ lang: 'en', fold: { cons: true }, mode: 'simple' });
  });

  it('logs out', async () => {
    const { call, login } = setup();
    const cookie = await login();
    const r = await call('POST', '/api/logout', { cookie });
    expect(r.cookies[0]).toContain('Max-Age=0');
    expect(JSON.parse((await call('GET', '/api/me', { cookie })).body)).toEqual({ user: null });
  });
});

describe('building catalog', () => {
  it('is fetched again when the town has a building it does not know', async () => {
    const { login, mh, store } = setup();
    await store.putCatalog('buildings', { 3: 'small_armor_#00' }, Math.floor(Date.now() / 1000) + 3600);
    await login();
    expect(mh.calls.map((c) => c.type)).toEqual(['me', 'buildings']);
  });
});

describe('MyHordes answers that are not plain JSON', () => {
  it('reads JSON printed after a notice', () => {
    expect(parseLoose('<br /><b>Deprecated</b>: x in y.php<br />{"id":42,"map":{"id":1}}')).toEqual({ id: 42, map: { id: 1 } });
    expect(parseLoose('<html>nope</html>')).toBeUndefined();
  });

  it('names the call that failed and logs what came back, without the keys', async () => {
    const store = createMemoryStore();
    const logs = [];
    const warn = console.warn;
    console.warn = (m) => logs.push(m);
    try {
      const handler = createHandler({
        store, appkey: async () => 'APPKEY', origins: [SITE],
        fetch: async () => new Response(`<html>oops ${KEY}</html>`, { status: 200, headers: { 'content-type': 'text/html' } }),
      });
      const r = await handler({ rawPath: '/api/login', headers: {}, requestContext: { http: { method: 'POST' } }, body: `key=${KEY}` });
      expect(r.headers.location).toBe('/?login=bad_json_me');
      expect(logs.join(' | ')).toContain('MyHordes me: HTTP 200, text/html');
      expect(logs.join(' | ')).not.toContain(KEY);
    } finally {
      console.warn = warn;
    }
  });
});
