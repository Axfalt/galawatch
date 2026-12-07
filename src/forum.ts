// Tonight's watch as a MyHordes forum post (Twino markup), to paste on the town forum (FV).
import { ITEMS, PROFESSIONS, RESOURCES, STATUSES, type ItemProto, type Lang } from './data/game';
import { fmtPct, watchesLabel, type T } from './i18n';
import { carriedOf, computeWatch, fullTownDef, itemDefense, itemOutcome } from './engine/rules';
import type { Plan } from './engine/types';

/** The job emote of each profession (always available on the forum); none for the undecided. */
const JOB_EMOTE: Record<string, string> = {
  basic: ':basic:', collec: ':scav:', guardian: ':guard:', hunter: ':scout:', survivalist: ':surv:', shaman: ':sham:', tech: ':tech:', tamer: ':tamer:',
};

/** Above this death chance (%), a watcher's risk is shown as a warning (the app's orange/red). */
const RISKY = 20;

/** The game's emote for an item (`:item_<icon>:`), when it has one. */
const emoteOf = (it: { icon: string; emote?: boolean }) => (it.emote ? `:item_${it.icon}:` : null);

/**
 * The post: a summary of the night (attack, defenses, coverage, deaths), one line per watcher with their items, then
 * folded parts: each watcher's detail, and what to take from the bank. `plan` is the day's view (the watch shown).
 * Items show as their forum emote when the game has one; warnings (coverage short, high risk, items lost) as [bad].
 */
export function forumPost(plan: Plan, t: T, lang: Lang, link: string): string {
  const L = (l: { fr: string; en: string }) => l[lang];
  const { town } = plan;
  const tot = computeWatch(plan);
  const byId = new Map(plan.citizens.map((c) => [c.id, c]));
  const dec = (x: number) => x.toFixed(2).replace('.', lang === 'fr' ? ',' : '.');
  const pct = (x: number) => fmtPct(lang, x);
  const bad = (s: string) => `[bad]${s}[/bad]`;
  const risk = (d: number) => (d > RISKY ? bad(`[b]${pct(d)}[/b]`) : `[b]${pct(d)}[/b]`);
  // an item: its emote (count first), else its name in italics
  const item = (it: ItemProto, n: number) => `${n > 1 ? `${n}× ` : ''}${emoteOf(it) ?? `[i]${L(it.label)}[/i]`}`;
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
  out.push(`:death: ${t('sumDeaths')} : [b]${dec(tot.expectedDeaths)}[/b]`);
  out.push('{hr}');

  // ---- one line per watcher
  out.push(`[b]:human: ${t('watchers')} (${tot.count}/${tot.cap})[/b]`);
  if (!plan.watch.length) out.push(`[i]${t('fvNobody')}[/i]`);
  for (const w of plan.watch) {
    const c = byId.get(w.citizenId);
    const calc = tot.calcs.get(w.citizenId);
    if (!c || !calc) continue;
    const items = Object.entries(w.items).flatMap(([id, n]) => { const it = ITEMS.get(id); return it ? [item(it, n)] : []; });
    const sts = c.statuses.map((s) => STATUSES.get(s)?.label[lang]).filter(Boolean);
    out.push(`[*] ${JOB_EMOTE[c.profession] ?? ':human:'} [b]${c.name}[/b] · [b]${calc.def}[/b] :def: · ${risk(calc.death)} :death:`
      + `${items.length ? ` :arrowright: ${items.join(' ')}` : ''}${sts.length ? ` [i](${sts.join(', ').toLowerCase()})[/i]` : ''}`);
  }

  if (plan.watch.length) {
    // ---- each watcher in detail
    out.push('', `[collapse=${t('fvDetail')}]`);
    plan.watch.forEach((w, i) => {
      const c = byId.get(w.citizenId);
      const calc = tot.calcs.get(w.citizenId);
      if (!c || !calc) return;
      if (i) out.push('');
      const job = PROFESSIONS.get(c.profession);
      out.push(`${JOB_EMOTE[c.profession] ?? ':human:'} [b]${c.name}[/b] [i]· ${job ? `${L(job.label)} · ` : ''}${watchesLabel(t, c.pastWatches)}[/i]`);
      out.push(`[*] :def: [b]${calc.def}[/b] · :death: ${risk(calc.death)} · :wound: ${pct(calc.wound)} · :horror: ${town.trebuchet ? '—' : pct(calc.terror)}`);
      const sts = c.statuses.map((s) => STATUSES.get(s)?.label[lang]).filter(Boolean);
      if (sts.length) out.push(`[*] [i]${t('fvStatuses')} : ${sts.join(', ')}[/i]`);
      for (const [id, n] of Object.entries(w.items)) {
        const it = ITEMS.get(id);
        if (!it) continue;
        const d = itemDefense(it, town) * n;
        const fate = itemOutcome(it, town);
        // what the night does to it, as a warning; an emptied weapon with what reloads it
        const res = fate === 'emptied' && it.reload?.uses ? RESOURCES.get(it.reload.uses) : undefined;
        const lost = fate !== 'kept' && fate !== 'inactive' ? bad(t(`fate_${fate}`).toLowerCase()) + (res ? ` ${emoteOf(res) ?? `[i]${L(res.label)}[/i]`}` : '') : '';
        const bits = [d ? `${d > 0 ? '+' : ''}${d} :def:` : '', lost].filter(Boolean);
        out.push(`[*] ${n > 1 ? `${n}× ` : ''}${emoteOf(it) ? `${emoteOf(it)} ` : ''}${L(it.label)}${bits.length ? ` · ${bits.join(' · ')}` : ''}`);
      }
    });
    out.push('[/collapse]');

    // ---- what the watchers take from the bank (a guardian's own shield is not in it)
    const take = Object.entries(carriedOf(plan.watch, plan.citizens)).filter(([, n]) => n > 0);
    if (take.length) {
      out.push(`[collapse=${t('fvBank')}]`);
      for (const [id, n] of take.sort((a, b) => b[1] - a[1])) {
        const it = ITEMS.get(id);
        if (it) out.push(`[*] [b]${n}×[/b] ${emoteOf(it) ? `${emoteOf(it)} ` : ''}${L(it.label)}`);
      }
      out.push('[/collapse]');
    }
  }

  out.push('', `[i]${t('fvMadeWith')} [link=${link}]GalaWatch[/link][/i]`);
  return out.join('\n');
}
