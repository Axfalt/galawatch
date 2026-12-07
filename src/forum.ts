// Tonight's watch as a MyHordes forum post (Twino markup), to paste on the town forum (FV).
import { ITEMS, PROFESSIONS, STATUSES, type Lang } from './data/game';
import { fmtPct, watchesLabel, type T } from './i18n';
import { carriedOf, computeWatch, fullTownDef, itemDefense, itemOutcome } from './engine/rules';
import type { Plan } from './engine/types';

/** The job emote of each profession (always available on the forum); none for the undecided. */
const JOB_EMOTE: Record<string, string> = {
  basic: ':basic:', collec: ':scav:', guardian: ':guard:', hunter: ':scout:', survivalist: ':surv:', shaman: ':sham:', tech: ':tech:', tamer: ':tamer:',
};

/**
 * The post: a summary of the night (attack, defenses, coverage, deaths), one line per watcher with their items, then
 * folded parts: each watcher's detail, and what to take from the bank. `plan` is the day's view (the watch shown).
 */
export function forumPost(plan: Plan, t: T, lang: Lang, link: string): string {
  const L = (l: { fr: string; en: string }) => l[lang];
  const { town } = plan;
  const tot = computeWatch(plan);
  const byId = new Map(plan.citizens.map((c) => [c.id, c]));
  const dec = (x: number) => x.toFixed(2).replace('.', lang === 'fr' ? ',' : '.');
  const pct = (x: number) => fmtPct(lang, x);
  const out: string[] = [];

  out.push(`[big][b]:guard: ${t('fvTitle', { n: town.day })}${town.name ? ` · ${town.name}` : ''}[/b][/big]`, '');
  out.push(`:zhead: ${t('sumAttack')} : [b]${town.attackMin === town.attackMax ? town.attackMax : `${town.attackMin}–${town.attackMax}`}[/b]`);
  out.push(`:def: ${t('sumTownDef')} : [b]${fullTownDef(town)}[/b]${(town.dump ?? 0) > 0 ? ` (${t('dumpOf', { n: town.dump ?? 0 })})` : ''}`);
  if (tot.need > 0) {
    out.push(`:warning: ${t('sumNeed')} : [b]${tot.need}[/b]`);
    out.push(`:fortify: ${t('sumWatch')} : [b]${tot.total}[/b] :arrowright: ${t('sumCoverage')} [b]${pct(Math.round(tot.coverage * 100))}[/b]`);
  } else {
    out.push(`:done: ${t('fvNoNeed')} · ${t('sumWatch')} : [b]${tot.total}[/b]`);
  }
  out.push(`:death: ${t('sumDeaths')} : [b]${dec(tot.expectedDeaths)}[/b]`);
  out.push('{hr}');

  out.push(`[b]${t('watchers')} (${tot.count}/${tot.cap})[/b]`);
  if (!plan.watch.length) out.push(`[i]${t('fvNobody')}[/i]`);
  const itemList = (items: Record<string, number>) => Object.entries(items)
    .map(([id, n]) => { const it = ITEMS.get(id); return it ? `${n > 1 ? `${n}× ` : ''}${L(it.label)}` : null; })
    .filter(Boolean).join(', ');
  for (const w of plan.watch) {
    const c = byId.get(w.citizenId);
    const calc = tot.calcs.get(w.citizenId);
    if (!c || !calc) continue;
    const items = itemList(w.items);
    out.push(`[*] ${JOB_EMOTE[c.profession] ?? ':human:'} [b]${c.name}[/b] : ${calc.def} :def: · ${pct(calc.death)} :death:${items ? ` · ${items}` : ''}`);
  }

  if (plan.watch.length) {
    out.push('', `[collapse=${t('fvDetail')}]`);
    plan.watch.forEach((w, i) => {
      const c = byId.get(w.citizenId);
      const calc = tot.calcs.get(w.citizenId);
      if (!c || !calc) return;
      if (i) out.push('');
      const job = PROFESSIONS.get(c.profession);
      out.push(`[b]${c.name}[/b]${job ? ` · ${L(job.label)}` : ''} · ${watchesLabel(t, c.pastWatches)}`);
      out.push(`[*] ${t('defense')} ${calc.def} · ${t('death')} ${pct(calc.death)} · ${t('wound')} ${pct(calc.wound)} · ${t('terror')} ${town.trebuchet ? '—' : pct(calc.terror)}`);
      const sts = c.statuses.map((s) => STATUSES.get(s)?.label[lang]).filter(Boolean);
      if (sts.length) out.push(`[*] ${t('fvStatuses')} : ${sts.join(', ')}`);
      for (const [id, n] of Object.entries(w.items)) {
        const it = ITEMS.get(id);
        if (!it) continue;
        const d = itemDefense(it, town) * n;
        const fate = itemOutcome(it, town);
        const bits = [d ? `${d > 0 ? '+' : ''}${d} ${t('fvDef')}` : '', fate !== 'kept' && fate !== 'inactive' ? t(`fate_${fate}`).toLowerCase() : ''].filter(Boolean);
        out.push(`[*] ${n > 1 ? `${n}× ` : ''}${L(it.label)}${bits.length ? ` (${bits.join(', ')})` : ''}`);
      }
    });
    out.push('[/collapse]');

    // what the watchers take from the bank (a guardian's own shield is not in it)
    const take = Object.entries(carriedOf(plan.watch, plan.citizens)).filter(([, n]) => n > 0);
    if (take.length) {
      out.push(`[collapse=${t('fvBank')}]`);
      for (const [id, n] of take.sort((a, b) => b[1] - a[1])) {
        const it = ITEMS.get(id);
        if (it) out.push(`[*] ${n}× ${L(it.label)}`);
      }
      out.push('[/collapse]');
    }
  }

  out.push('', `[i]${t('fvMadeWith')} [link=${link}]GalaWatch[/link][/i]`);
  return out.join('\n');
}
