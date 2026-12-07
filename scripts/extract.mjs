// Extracts everything GalaWatch needs about the night watch from a MyHordes checkout
// and copies the game images it uses into public/game/.
//
// Usage: node scripts/extract.mjs [path-to-myhordes]   (default: E:/code/myhordes or $MYHORDES_DIR)
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';

const ROOT = path.resolve(process.argv[2] || process.env.MYHORDES_DIR || 'E:/code/myhordes');
const OUT_JSON = path.resolve('src/data/game.json');
const OUT_IMG = path.resolve('public/game');
const SVC = path.join(ROOT, 'packages/myhordes-fixtures/src/templates/Service');
const read = (p) => fs.readFileSync(p, 'utf8');
const fail = (msg) => { console.error('extract: ' + msg); process.exit(1); };
if (!fs.existsSync(SVC)) fail(`MyHordes fixtures not found under ${ROOT}`);

// ---------- translations ----------
// one dictionary per domain: the same German text can be translated differently in two domains
// (e.g. "Ration Wasser" is an item in "items" but a town-start message in "game")
const DOMAINS = ['items', 'game', 'buildings'];
const tr = {};
for (const lang of ['fr', 'en']) {
  tr[lang] = {};
  for (const dom of DOMAINS) {
    const f = path.join(ROOT, `translations/${dom}+intl-icu.${lang}.yml`);
    tr[lang][dom] = fs.existsSync(f) ? yaml.load(read(f)) || {} : {};
  }
}
// Gendered labels are ICU "select" strings: keep the neutral "other" branch of the outermost select.
const icu = (v) => {
  let r = String(v).trim();
  while (r.startsWith('{')) {
    const m = r.match(/other\s*\{([^{}]*)\}\s*\}\s*$/);
    if (!m) break;
    r = m[1].trim();
  }
  return r;
};
const lookup = (lang, de, dom) => [dom, ...DOMAINS.filter((d) => d !== dom)].map((d) => tr[lang][d][de]).find((v) => v !== undefined) ?? de;
const t = (de, dom = 'items') => ({ de, fr: icu(lookup('fr', de, dom)), en: icu(lookup('en', de, dom)) });

// ---------- items ----------
// PHP string argument, single- or double-quoted (e.g. ->label("'Wake The Dead'"))
const strArg = (stmt, m) => {
  const r = stmt.match(new RegExp(`->${m}\\(\\s*(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)")\\s*\\)`));
  return r ? (r[1] ?? r[2]).replace(/\\(['"])/g, '$1') : undefined;
};
const numArg = (stmt, m) => { const r = stmt.match(new RegExp(`->${m}\\(\\s*(-?\\d+)\\s*\\)`)); return r ? Number(r[1]) : undefined; };
const boolArg = (stmt, m) => { const r = stmt.match(new RegExp(`->${m}\\(\\s*(true|false)\\s*\\)`)); return r ? r[1] === 'true' : undefined; };

const items = new Map();
const uniqueKey = (base) => { let i = 0, k; do { k = `${base}_#${String(i).padStart(2, '0')}`; i++; } while (items.has(k)); return k; };
const itemSrc = read(path.join(SVC, 'ItemDataService.php'));
for (const raw of itemSrc.split('->commit()')) {
  const stmt = raw.slice(raw.lastIndexOf('$container'));
  if (!stmt.startsWith('$container')) continue;
  const fields = {};
  for (const k of ['label', 'icon', 'category']) { const v = strArg(stmt, k); if (v !== undefined) fields[k] = v; }
  for (const k of ['watchpoint', 'watchimpact', 'deco', 'bagExtensionType']) { const v = numArg(stmt, k); if (v !== undefined) fields[k] = v; }
  const heavy = boolArg(stmt, 'heavy'); if (heavy !== undefined) fields.heavy = heavy;
  // usable as :item_<icon>: on the forum
  const emote = boolArg(stmt, 'isEmote'); if (emote !== undefined) fields.isEmote = emote;
  let m;
  if (/->add\(\)/.test(stmt)) {
    items.set(uniqueKey(fields.icon), { watchpoint: 0, watchimpact: 0, heavy: false, ...fields });
  } else if ((m = stmt.match(/->modify\('([^']+)'\)/))) {
    if (items.has(m[1])) Object.assign(items.get(m[1]), fields);
  } else if ((m = stmt.match(/->clone\('([^']+)'\)/))) {
    const base = items.get(m[1]);
    if (base) { const o = { ...base, ...fields }; items.set(uniqueKey(o.icon), o); }
  }
}
if (items.size < 300) fail(`only ${items.size} items parsed, the fixture format probably changed`);

// properties
const propSrc = read(path.join(SVC, 'ItemPropertyDataService.php'));
const props = {};
for (const m of propSrc.matchAll(/'([a-z0-9_]+_#\d\d)'\s*=>\s*\[([^\]]*)\]/g))
  props[m[1]] = [...m[2].matchAll(/'([a-z_0-9]+)'/g)].map((x) => x[1]);

// what happens to the item when zombies get past the walls
const actSrc = read(path.join(SVC, 'ActionDataService.php'));
const nwBlock = actSrc.slice(actSrc.indexOf("'items_nw'"), actSrc.indexOf("'items_cata'"));
const nw = {};
for (const m of nwBlock.matchAll(/'([a-z0-9_]+_#\d\d)'\s*=>\s*'([a-z_]+)'/g)) nw[m[1]] = m[2];
const fateOf = (id) => {
  const a = nw[id];
  if (!a || a === 'nw_void') return 'intact';
  if (a === 'nw_destroy') return 'used';
  if (a === 'nw_break') return 'broken';
  if (a.startsWith('nw_empty')) return 'emptied';
  return 'intact';
};

// Reloading: the night action morphs the weapon into its empty version; a "load"/"fill" action on the
// empty version consumes a resource (battery, water…) and morphs it back.
const effSrc = read(path.join(ROOT, 'packages/myhordes-fixtures/src/templates/Data/ActionEffectProvider.php'));
const effMorph = {}, effConsume = {};
for (const m of effSrc.matchAll(/identifier\('([a-z0-9_]+)'\)->add\(new ItemEffect\(\)->morphSource\('([a-z0-9_]+_#\d\d)'\)\)/g)) effMorph[m[1]] = m[2];
for (const m of effSrc.matchAll(/identifier\('([a-z0-9_]+)'\)->add\(new ItemEffect\(\)->consume\('([a-z0-9_]+_#\d\d)'\)\)/g)) effConsume[m[1]] = m[2];
const actionResults = {};
for (const m of actSrc.matchAll(/^\s*'([a-z0-9_]+)'\s*=>\s*\[\s*'label'.*?'result'\s*=>\s*\[([^\]]*)\]/gm))
  actionResults[m[1]] = [...m[2].matchAll(/'([a-z0-9_]+)'/g)].map((x) => x[1]);
const itemsBlock = actSrc.slice(actSrc.indexOf("            'items' => ["), actSrc.indexOf("'items_nw'"));
const itemActions = {};
for (const m of itemsBlock.matchAll(/'([a-z0-9_]+_#\d\d)'\s*=>\s*\[([^\]]*)\]/g))
  itemActions[m[1]] = [...m[2].matchAll(/'([a-z0-9_]+)'/g)].map((x) => x[1]);
const reloadOf = (id) => {
  const a = nw[id];
  if (!a?.startsWith('nw_empty')) return undefined;
  const empty = (actionResults[a] ?? []).map((r) => effMorph[r]).find(Boolean);
  if (!empty) return undefined;
  for (const act of itemActions[empty] ?? []) {
    const res = actionResults[act] ?? [];
    const uses = res.map((r) => effConsume[r]).filter(Boolean);
    const into = res.map((r) => effMorph[r]).find(Boolean);
    if (uses.length && into) return { empty, uses: uses[0], into };
  }
  return { empty };
};

// essential (profession) starting items: they count on the watch even without the Armory
const profSrc = read(path.join(SVC, 'CitizenProfessionDataService.php'));
const professions = [];
for (const m of profSrc.matchAll(/'([a-z]+)'\s*=>\s*\['hero'\s*=>\s*(true|false),\s*'icon'\s*=>\s*'([a-z_]+)'.*?'label'\s*=>\s*'([^']+)',\s*'items'\s*=>\s*\[([^\]]*)\]/g))
  professions.push({ id: m[1], hero: m[2] === 'true', icon: m[3], label: t(m[4], 'game'), items: [...m[5].matchAll(/'([^']+)'/g)].map((x) => x[1]) });
if (professions.length < 8) fail('professions not parsed');
const essential = new Set(professions.flatMap((p) => p.items));

// Items that extend the rucksack (bagExtensionType: 1 = bag, 2 = belt; a citizen holds one of each kind,
// TransferItemListener). The slots each adds are in InventoryHandler::getSize: "if (<items>) $base += N".
const sizeSrc = read(path.join(ROOT, 'src/Service/InventoryHandler.php'));
const sizeFn = sizeSrc.slice(sizeSrc.indexOf('public function getSize('), sizeSrc.indexOf('public function getHeavyItemSize('));
const bagSlots = {};
let prev = sizeFn.indexOf('$base = 4');
for (const m of sizeFn.matchAll(/\$base \+= (\d+);/g)) {
  for (const x of sizeFn.slice(prev, m.index).matchAll(/'([a-z0-9_]+_#\d\d)'/g)) bagSlots[x[1]] = Number(m[1]);
  prev = m.index + m[0].length;
}
const carriers = [...items].filter(([, it]) => it.bagExtensionType > 0).map(([id]) => id);
if (carriers.length < 3) fail('bag items (bagExtensionType) not found');
for (const id of carriers) if (!bagSlots[id]) fail(`slots of bag item ${id} not found in InventoryHandler::getSize`);
console.log('bags:', carriers.map((id) => `${id} +${bagSlots[id]}`).join(' '));

const CAT_PROPS = ['nw_ikea', 'nw_armory', 'nw_trebuchet', 'nw_shooting'];
const watchItems = [];
for (const [id, it] of items) {
  // chkspk = Psychedelic Spiritual Counsel: worth nothing itself, +15 per watcher (engine rule)
  if (!it.watchpoint && !it.watchimpact && id !== 'chkspk_#00' && !it.bagExtensionType) continue;
  const p = props[id] || [];
  watchItems.push({
    id, icon: it.icon, label: t(it.label), def: it.watchpoint, survival: it.watchimpact, heavy: !!it.heavy,
    cats: CAT_PROPS.filter((c) => p.includes(c)), stack: p.includes('nw_impact_cumul'),
    // emptied with nothing that reloads it (torch, os charnu…): it comes back as its worn version, for good
    essential: essential.has(id), fate: fateOf(id) === 'emptied' && !reloadOf(id)?.uses ? 'worn' : fateOf(id), category: it.category,
    ...(reloadOf(id) ? { reload: reloadOf(id) } : {}),
    ...(it.isEmote ? { emote: true } : {}),
    ...(it.bagExtensionType ? { bag: { type: it.bagExtensionType, slots: bagSlots[id] } } : {}),
  });
}
// resources used to reload weapons (batteries, water…), with their own labels and icons
const resources = [...new Set(watchItems.map((i) => i.reload?.uses).filter(Boolean))].map((id) => {
  const it = items.get(id);
  if (!it) fail(`reload resource ${id} not found`);
  return { id, icon: it.icon, label: t(it.label), ...(it.isEmote ? { emote: true } : {}) };
});
for (const r of resources) r.kind = 'reload';

// Watch boosts kept as merged stocks: alcohol (any item whose action makes you drunk) and drugs whose first
// dose never makes you addicted (drugged only; the random drug, which can, is left out). Full action text is
// needed: random drugs list their outcomes in nested groups.
const actStarts = [...actSrc.matchAll(/^\s*'([a-z0-9_]+)'\s*=>\s*\[\s*'label'/gm)];
const actionText = {};
actStarts.forEach((m, i) => { actionText[m[1]] = actSrc.slice(m.index, actStarts[i + 1]?.index ?? m.index + 4000); });
const resultsOf = (a) => (actionText[a] ?? '').slice((actionText[a] ?? '').indexOf("'result'"));
// alcohol: 'drunk' is a sure result (top level), not one outcome among others of a random drug
const topResults = (a) => { const r = resultsOf(a); const g = r.indexOf('[', r.indexOf('[') + 1); return g < 0 ? r : r.slice(0, g); };
const isAlcohol = (id) => (itemActions[id] ?? []).some((a) => /'drunk'/.test(topResults(a)));
const isSafeDrug = (id) => (itemActions[id] ?? []).some((a) => {
  const txt = actionText[a] ?? '';
  return /'meta'\s*=>\s*\[[^\]]*'drug_1'/.test(txt) && /'drug_any'/.test(resultsOf(a)) && !/'drug_addict'/.test(resultsOf(a));
});
const pool = (id, label, test, prefer, status) => {
  const members = [...items.keys()].filter(test);
  if (!members.length) fail(`no item for ${id}`);
  const lead = items.get(members.includes(prefer) ? prefer : members[0]);
  return { id, kind: 'boost', status, icon: lead.icon, label, members: members.map((m) => ({ id: m, label: t(items.get(m).label) })) };
};
resources.push(
  pool('alcohol', { de: 'Alkohol', fr: 'Alcool', en: 'Alcohol' }, isAlcohol, 'vodka_#00', 'drunk'),
  pool('drugs', { de: 'Drogen (ohne Sucht)', fr: 'Drogues sans dépendance', en: 'Drugs (no addiction)' }, isSafeDrug, 'drug_#00', 'drugged'),
);
// doped guard dog: the tamer feeds the dog a steak ('consume_steak'), one per night it guards doped
const steak = effConsume['consume_steak'];
if (!steak || !items.has(steak)) fail('steak (consume_steak) not found');
resources.push(pool('steak', t(items.get(steak).label), (id) => id === steak, steak, 'tamer_guard_2'));
console.log('alcohol:', resources.at(-3).members.map((m) => m.id).join(' '));
console.log('drugs:', resources.at(-2).members.map((m) => m.id).join(' '));

for (const it of watchItems) if (it.reload) {
  const e = items.get(it.reload.empty);
  if (e) { it.reload.emptyLabel = t(e.label); it.reload.emptyIcon = e.icon; }
}

// ---------- statuses ----------
const stSrc = read(path.join(SVC, 'CitizenStatusDataService.php'));
const statuses = [];
for (const m of stSrc.matchAll(/'([a-z_0-9]+)'\s*=>\s*\[([^\]]*?'label'\s*=>\s*'((?:[^'\\]|\\.)*)'[^\]]*)\]/g)) {
  const body = m[2];
  const def = body.match(/'nw_def'\s*=>\s*(-?[\d.]+)/), death = body.match(/'nw_death'\s*=>\s*(-?[\d.]+)/);
  if (!def && !death && m[1] !== 'good_smell') continue;
  statuses.push({ id: m[1], label: t(m[3].replace(/\\'/g, "'"), 'game'), def: def ? Number(def[1]) : 0, death: death ? Math.round(Number(death[1]) * 100) : 0 });
}
if (!statuses.find((s) => s.id === 'drunk')) fail('statuses not parsed');
// ghoul is a role, not a status, but plays like one on the watch: −5 % death (CitizenChanceQueryListener)
statuses.push({ id: 'ghoul', label: t('Ghul', 'game'), def: 0, death: -5 });

// ---------- buildings ----------
const bSrc = read(path.join(SVC, 'BuildingDataService.php'));
// Building ids follow the same scheme as items: (identifier ?? icon) + "_#NN".
const bDefs = {};
for (const stmt of bSrc.split('->commit(')) {
  const icon = strArg(stmt, 'icon'), label = strArg(stmt, 'label');
  if (!icon || !label || !stmt.includes('->add()')) continue;
  const base = strArg(stmt, 'identifier') ?? icon;
  let i = 0, k;
  do { k = `${base}_#${String(i).padStart(2, '0')}`; i++; } while (bDefs[k]);
  bDefs[k] = { icon, label };
}
const BUILDINGS = ['small_round_path_#00', 'small_armor_#00', 'small_ikea_#00', 'small_animfence_#00', 'small_sewers_#00', 'small_grinder2_#00',
  'small_watchmen_#02', 'small_sprinkler_#00', 'small_gazspray_#00', 'small_catapult3_#00', 'item_shield_#00', 'small_valve_#00', 'small_pool_#00'];
const buildings = BUILDINGS.map((id) => {
  if (!bDefs[id]) fail(`building ${id} not found`);
  return { id, icon: bDefs[id].icon, label: t(bDefs[id].label, 'buildings') };
});

// ---------- images ----------
const IMG = path.join(ROOT, 'assets/img');
const copies = [];
const want = (src, dst) => copies.push([path.join(IMG, src), path.join(OUT_IMG, dst)]);
for (const it of watchItems) want(`item/item_${it.icon}.gif`, `item/${it.icon}.gif`);
for (const s of statuses) want(`status/status_${s.id}.gif`, `status/${s.id}.gif`);
for (const p of professions) want(`professions/${p.icon}.gif`, `professions/${p.icon}.gif`);
for (const b of buildings) want(`building/${b.icon}.gif`, `building/${b.icon}.gif`);
for (const n of ['small_def', 'small_def_broken', 'death', 'small_human', 'small_zombie', 'small_warning', 'Small_broken', 'small_x', 'small_more', 'small_help'])
  want(`icons/${n}.gif`, `icons/${n}.gif`);
for (const n of ['bg_content.jpg', 'bg_content_header_fr.jpg', 'bg_content_header_en.jpg', 'bg_content_footer.gif', 'bg_button.gif', 'bg_menu.jpg'])
  want(`background/${n}`, `ui/${n}`);
for (const n of ['00', '01', '02', '10', '12', '20', '21', '22']) want(`background/box/panel_${n}.gif`, `ui/panel_${n}.gif`);
want('background/inventory/inv_bank.gif', 'ui/inv_bank.gif');
want('item/item_bag.gif', 'item/bag.gif');
for (const r of resources) want(`item/item_${r.icon}.gif`, `item/${r.icon}.gif`);
// what a worn / emptied item becomes (a burnt-out torch…): shown next to "S’use"
for (const it of watchItems) if (it.reload?.emptyIcon) want(`item/item_${it.reload.emptyIcon}.gif`, `item/${it.reload.emptyIcon}.gif`);
let missing = 0;
for (const [src, dst] of copies) {
  if (!fs.existsSync(src)) { missing++; console.warn('missing image: ' + path.relative(ROOT, src)); continue; }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}
for (const it of watchItems) it.hasIcon = fs.existsSync(path.join(OUT_IMG, `item/${it.icon}.gif`));

// ---------- write ----------
const fatigue = {};
const lis = read(path.join(ROOT, 'src/EventListener/Game/Citizen/CitizenChanceQueryListener.php'));
const maps = [...lis.matchAll(/\$watchMap = \[([^\]]+)\]/g)].map((m) => m[1].split(',').map((x) => Math.round(Number(x) * 100)));
if (maps.length !== 2) fail('watch fatigue tables not found');
fatigue.pro = maps[0]; fatigue.normal = maps[1];

fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
watchItems.sort((a, b) => a.id.localeCompare(b.id));
fs.writeFileSync(OUT_JSON, JSON.stringify({ fatigue, items: watchItems, resources, statuses, professions, buildings }, null, 1) + '\n');
console.log(`extract: ${watchItems.length} watch items, ${statuses.length} statuses, ${professions.length} professions, ${buildings.length} buildings, ${copies.length - missing} images (${missing} missing)`);
