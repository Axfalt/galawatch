// Tonight's watch as a MyHordes forum post (Twino markup), to paste on the town forum (FV).
import { ITEMS, PROFESSIONS, STATUSES, type ItemProto, type Lang } from './data/game';
import { fmtChance, fmtDeaths, fmtPct, watchesLabel, type T } from './i18n';
import { bankable, computeWatch, fullTownDef } from './engine/rules';
import type { Plan } from './engine/types';

/** The job emote of each profession (always available on the forum); none for the undecided. */
const JOB_EMOTE: Record<string, string> = {
  basic: ':basic:', collec: ':scav:', guardian: ':guard:', hunter: ':scout:', survivalist: ':surv:', shaman: ':sham:', tech: ':tech:', tamer: ':tamer:',
};

/**
 * The states' emotes: those that show the same picture as the game's state icon. None for the others (hangover,
 * addiction, dehydration, good smell; the infection's has to be unlocked).
 */
const STATUS_EMOTE: Record<string, string> = {
  drunk: ':item_vodka:', drugged: ':drug:', immune: ':item_disinfect:', terror: ':horror:', healed: ':heal:', thirst1: ':water:', ghoul: ':ghoul:',
  tamer_guard_1: ':tamer:', tamer_guard_2: ':tamer:',
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`wound${n}`, ':wound:'])),
};

/** Above this death chance (%), a watcher's risk is shown as a warning (the app's orange/red). */
const RISKY = 20;

/** Items without an emote of their own that borrow one: the forum's rucksack, the guardian's shield, or the emote of the weapon's empty version. */
const BORROWED: Record<string, string> = {
  bag: ':bag:', shield: ':guard:',
  lpoint1: ':item_lpoint:', lpoint2: ':item_lpoint:', lpoint3: ':item_lpoint:', lpoint4: ':item_lpoint:',
  watergun_1: ':item_watergun_empty:', watergun_2: ':item_watergun_empty:', watergun_3: ':item_watergun_empty:',
  pilegun: ':item_pilegun_empty:',
};

/**
 * An item's forum emote: its own (`:item_<icon>:`) or a borrowed one. None for the others (larger bag, Caddie and belt included).
 */
export const emoteOf = (it: ItemProto): string | null =>
  it.emote ? `:item_${it.icon}:` : BORROWED[it.icon] ?? null;

/**
 * The post: the night in figures (attack, defenses, coverage, deaths), then a fold per watcher, titled with their name: job,
 * figures and states on :arrowright: lines, then the items as a list. `plan` is the day's view (the watch shown). Items
 * show with their forum emote when there is one, bulky ones in bold; warnings (coverage short, defense missing, high risk) as [bad].
 */
/** `link`: the town's share link (GalaWatch opens on this town and watch). */
export function forumPost(plan: Plan, t: T, lang: Lang, link: string): string {
  const L = (l: { fr: string; en: string }) => l[lang];
  const { town } = plan;
  const tot = computeWatch(plan);
  const byId = new Map(plan.citizens.map((c) => [c.id, c]));
  const pct = (x: number) => fmtPct(lang, x);
  const bad = (s: string) => `[bad]${s}[/bad]`;
  const risk = (d: number) => (d > RISKY ? bad(`[b]${pct(d)}[/b]`) : `[b]${pct(d)}[/b]`);
  const out: string[] = [];

  // ---- the night in figures
  out.push(`[big][b]:guard: ${t('fvTitle', { n: town.day })}${town.name ? ` · ${town.name}` : ''}[/b][/big]`, '');
  out.push(`:zhead: ${t('sumAttack')} : [b]${town.attackMin === town.attackMax ? town.attackMax : `${town.attackMin}–${town.attackMax}`}[/b]`);
  out.push(`:def: ${t('sumTownDef')} : [b]${fullTownDef(town)}[/b]${(town.dump ?? 0) > 0 ? ` [i](${t('dumpOf', { n: town.dump ?? 0 })})[/i]` : ''}`);
  if (tot.need > 0) {
    const cov = Math.round(tot.coverage * 100);
    const missing = tot.need - tot.total;
    out.push(`:warning: ${t('sumNeed')} : [b]${tot.need}[/b]`);
    out.push(`:fortify: ${t('sumWatch')} : [b]${tot.total}[/b] :arrowright: ${t('sumCoverage')} ${cov >= 100 ? `[b]${pct(cov)}[/b] :done:` : bad(`[b]${pct(cov)}[/b]`)}`);
    if (missing > 0) out.push(`:remove: ${bad(t('fvMissing', { n: missing }))}`);
  } else {
    out.push(`:done: [b]${t('fvNoNeed')}[/b] · ${t('sumWatch')} : [b]${tot.total}[/b]`);
  }
  out.push(`:death: ${t('sumDeaths')} : [b]${fmtChance(lang, tot.anyDeath)}[/b] [i](${t('deathsAvg', { n: fmtDeaths(lang, tot.expectedDeaths) })})[/i]`);
  out.push('{hr}');

  // ---- the watchers, a fold each: figures, states and items (bulky ones in bold, first)
  out.push('', `[b]:human: ${t('watchers')} (${tot.count}/${tot.cap})[/b]:`);
  if (!plan.watch.length) out.push(`[i]${t('fvNobody')}[/i]`);
  else {
    plan.watch.forEach((w) => {
      const c = byId.get(w.citizenId);
      const calc = tot.calcs.get(w.citizenId);
      if (!c || !calc) return;
      // a tag's value cannot hold brackets
      out.push(`[collapse=${c.name.replace(/[[\]]/g, '')}]`);
      const job = PROFESSIONS.get(c.profession);
      out.push(`${JOB_EMOTE[c.profession] ?? ':human:'} [i]${job ? `${L(job.label)} · ` : ''}${watchesLabel(t, c.pastWatches)}[/i]`);
      out.push(`:arrowright: :def: [b]${calc.def}[/b] · :death: ${risk(calc.death)} · :wound: ${pct(calc.wound)} · :horror: ${pct(calc.terror)}`);
      const items = Object.entries(w.items).flatMap(([id, n]) => { const it = ITEMS.get(id); return it ? [{ it, n }] : []; })
        .sort((a, b) => Number(b.it.heavy) - Number(a.it.heavy));
      // the guardian's shield comes with the job: told with the states, not as equipment handed out
      const sts = [...c.statuses.map((s) => { const st = STATUSES.get(s); return st && `${STATUS_EMOTE[s] ? `${STATUS_EMOTE[s]} ` : ''}${L(st.label)}`; }), ...items.filter(({ it }) => !bankable(it.id)).map(({ it }) => `${emoteOf(it) ? `${emoteOf(it)} ` : ''}${L(it.label)}`)].filter(Boolean);
      if (sts.length) out.push(`:arrowright: [i]${t('fvStatuses')} : ${sts.join(', ')}[/i]`);
      const equipment = items.filter((x) => bankable(x.it.id));
      if (equipment.length) out.push(`:arrowright: [i]${t('fvEquipment')} :[/i]`);
      for (const { it, n } of equipment) {
        const name = it.heavy ? `[b]${L(it.label)}[/b]` : L(it.label);
        out.push(`[*] ${n > 1 ? `${n}× ` : ''}${emoteOf(it) ? `${emoteOf(it)} ` : ''}${name}`);
      }
      out.push('[/collapse]');
    });
  }

  out.push('');
  out.push('', `[i]${t('fvMadeWith')} [link=${link}]GalaWatch[/link][/i]`);
  return out.join('\n');
}
