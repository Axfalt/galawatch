import { describe, expect, it } from 'vitest';
import { ITEMS } from './data/game';
import { emoteOf, forumPost } from './forum';
import { makeT } from './i18n';
import { emptyPlan, emptyTown } from './state';
import { planForDay } from './engine/rules';
import type { Plan } from './engine/types';

const plan: Plan = {
  ...emptyPlan(),
  town: { ...emptyTown(), name: 'Gala', day: 3, attackMin: 280, attackMax: 300, townDef: 40, roundPath: 1, armory: true },
  citizens: [
    { id: 'a', name: 'Ana', profession: 'guardian', pastWatches: 1, baths: 0, statuses: ['drunk'], strategy: -1, enduring: -1, proLegacy: false, away: false },
    { id: 'b', name: 'Bob', profession: 'none', pastWatches: 0, baths: 0, statuses: [], strategy: -1, enduring: -1, proLegacy: false, away: false },
  ],
  bank: { 'torch_#00': 2, 'bed_#00': 3, 'cutcut_#00': 1 },
  watch: [
    { citizenId: 'a', items: { 'cutcut_#00': 1, 'torch_#00': 1, 'shield_#00': 1 } },
    { citizenId: 'b', items: { 'bed_#00': 2 } },
  ],
};

describe('forum post', () => {
  const post = forumPost(planForDay(plan, 3), makeT('fr'), 'fr', 'https://gala.watch/');

  it('sums up the night', () => {
    expect(post).toContain('[big][b]:guard: Veille du jour 3 · Gala[/b][/big]');
    expect(post).toContain(':zhead: Attaque estimée : [b]280–300[/b]');
    expect(post).toMatch(/:death: Au moins un mort : \[b]\d+(,\d)?\s%\[\/b] \[i]\(\d,\d\d en moyenne\)\[\/i]/);
    expect(post).toContain('{hr}\n\n[b]:human: Veilleurs de la nuit (2/20)[/b]:\n[collapse=Ana]\n');
  });

  it('folds each watcher under their name: job, figures, states, then items with their emote, bulky ones in bold and first', () => {
    const fold = (name: string) => post.split(`[collapse=${name}]\n`)[1].split('[/collapse]')[0];
    const detail = fold('Ana'), bob = fold('Bob');
    expect(detail).toMatch(/^:guard: \[i]Gardien · 1 veille\[\/i]$/m);
    expect(detail).toMatch(/^:arrowright: :def: \[b]\d+\[\/b] · :death: \[b]\d+\s%\[\/b] · :wound: \d+\s% · :horror: \d+\s%$/m);
    expect(detail).toContain(':arrowright: [i]États : :item_vodka: Ivre, :guard: Bouclier antiémeute[/i]\n:arrowright: [i]Équipement :[/i]\n[*] ');
    // nothing handed out: no equipment line
    const bare = { ...plan, watch: [{ citizenId: 'a', items: { 'shield_#00': 1 } }] };
    expect(forumPost(planForDay(bare, 3), makeT('fr'), 'fr', 'x')).not.toContain('Équipement');
    expect(detail).not.toMatch(/^\[\*].*Bouclier/m);
    expect(detail).toMatch(/\[\*] :item_cutcut: Coupe-Coupe\n\[\*] Torche\n/);
    // the bed is bulky and has an emote; it comes before the rest of Bob's items
    expect(bob).toContain(':human: [i]');
    expect(bob).toContain('[*] 2× :item_bed: [b]Matelas[/b]');
    // no per-item figures any more
    expect(detail).not.toMatch(/\+\d+ :def:/);
  });

  it('gives a state its emote when there is one', () => {
    const p = { ...plan, citizens: plan.citizens.map((c) => ({ ...c, statuses: ['wound1', 'infection', 'ghoul'] })) };
    expect(forumPost(planForDay(p, 3), makeT('fr'), 'fr', 'x')).toContain('États : :wound: Blessure - Tête, Infecté(e), :ghoul: Goule');
  });

  it('gives an item its own emote, :bag: to the extra bag, that of the empty version to some weapons, none to the others', () => {
    const e = (id: string) => emoteOf(ITEMS.get(id)!);
    expect(['bed_#00', 'bag_#00'].map(e)).toEqual([':item_bed:', ':bag:']);
    expect([1, 2, 3, 4].map((n) => e(`lpoint${n}_#00`))).toEqual(Array(4).fill(':item_lpoint:'));
    expect([1, 2, 3].map((n) => e(`watergun_${n}_#00`))).toEqual(Array(3).fill(':item_watergun_empty:'));
    expect(e('pilegun_#00')).toBe(':item_pilegun_empty:');
    expect(['watergun_opt_1_#00', 'pilegun_up_#00'].map(e)).toEqual([null, null]);
    expect(['bagxl_#00', 'cart_#00', 'pocket_belt_#00', 'torch_#00'].map(e)).toEqual(Array(4).fill(null));
  });

  it('flags what goes wrong as [bad]: coverage short, defense missing', () => {
    expect(post).toMatch(/Couverture \[bad]\[b]\d+\s%\[\/b]\[\/bad]/);
    expect(post).toMatch(/:remove: \[bad]Il manque \d+ de défense\[\/bad]/);
  });

  it('ends with the link, two blank lines after the watchers', () => {
    expect(post).toMatch(/\[\/collapse]\n\n\n\[i]Préparé avec \[link=https:\/\/gala\.watch\/]GalaWatch\[\/link]\[\/i]$/);
  });

  it('closes every tag it opens, and uses no restricted tag or random insert', () => {
    for (const tag of ['b', 'big', 'i', 'bad', 'collapse', 'link']) {
      const open = post.match(new RegExp(`\\[${tag}[=\\]]`, 'g'))?.length ?? 0;
      expect(post.match(new RegExp(`\\[/${tag}]`, 'g'))?.length ?? 0).toBe(open);
    }
    expect(post).not.toMatch(/\[(announce|poll|html|modannounce|admannounce|glory)/);
    expect(post).not.toMatch(/\{(d\d+|coin|rps|card|letter|citizen|town|coords)/);
  });

  it('says so when nobody watches, without an empty detail', () => {
    const none = forumPost(planForDay({ ...plan, watch: [] }, 3), makeT('en'), 'en', 'x');
    expect(none).toContain('[i]Nobody is watching.[/i]');
    expect(none).not.toContain('[collapse');
  });
});
