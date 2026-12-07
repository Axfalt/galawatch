import { describe, expect, it } from 'vitest';
import { forumPost } from './forum';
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
  bank: { 'torch_#00': 2, 'bed_#00': 3 },
  watch: [{ citizenId: 'a', items: { 'torch_#00': 1, 'shield_#00': 1 } }, { citizenId: 'b', items: { 'bed_#00': 2 } }],
};

describe('forum post', () => {
  const post = forumPost(planForDay(plan, 3), makeT('fr'), 'fr', 'https://gala.watch/');

  it('sums up the night and lists each watcher with their job emote and items', () => {
    expect(post).toContain('[big][b]:guard: Veille du jour 3 · Gala[/b][/big]');
    expect(post).toContain('[b]280–300[/b]');
    expect(post).toMatch(/\[\*] :guard: \[b]Ana\[\/b] · \[b]\d+\[\/b] :def: · .+ :death: :arrowright: \[i]Torche\[\/i] .*\[i]\(ivre\)\[\/i]/);
    // the bed has a forum emote: shown as it, the count first
    expect(post).toMatch(/\[\*] :human: \[b]Bob\[\/b] · .* :arrowright: 2× :item_bed:/);
  });

  it('folds the detail and what to take from the bank (not the guardian’s own shield)', () => {
    expect(post).toContain('[collapse=Détail des veilleurs]');
    const bank = post.slice(post.indexOf('[collapse=À prendre en banque]'));
    expect(bank).toContain('[*] [b]2×[/b] :item_bed: Matelas');
    expect(bank).toContain('[*] [b]1×[/b] Torche');
    expect(bank).not.toMatch(/bouclier/i);
  });

  it('closes every tag it opens, and uses no restricted tag or random insert', () => {
    for (const tag of ['b', 'big', 'i', 'bad', 'collapse', 'link']) {
      const open = post.match(new RegExp(`\\[${tag}[=\\]]`, 'g'))?.length ?? 0;
      expect(post.match(new RegExp(`\\[/${tag}]`, 'g'))?.length ?? 0).toBe(open);
    }
    expect(post).not.toMatch(/\[(announce|poll|html|modannounce|admannounce|glory)/);
    expect(post).not.toMatch(/\{(d\d+|coin|rps|card|letter|citizen|town|coords)/);
  });

  it('flags what goes wrong as [bad]: coverage short, defense missing, items lost', () => {
    expect(post).toMatch(/Couverture \[bad]\[b]\d+\s%\[\/b]\[\/bad]/);
    expect(post).toMatch(/:remove: \[bad]Il manque \d+ de défense\[\/bad]/);
    expect(post).toMatch(/Torche · \+15 :def: · \[bad]/);
  });

  it('says so when nobody watches', () => {
    expect(forumPost(planForDay({ ...plan, watch: [] }, 3), makeT('en'), 'en', 'x')).toContain('[i]Nobody is watching.[/i]');
  });
});
