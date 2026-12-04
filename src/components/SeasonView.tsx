import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { GAME, ITEMS, RESOURCES, STATUSES, img } from '../data/game';
import { fmtPct, fmtSigned, useI18n, watchesLabel } from '../i18n';
import {
  SEASON_MAX_DAYS, SURVIVAL_STATUSES, attackRange, bankLeft, canCarry, computeWatch, dayStates, planForDay, projectSeason,
  seasonDays, statusRefusal, type SeasonCell,
} from '../engine/rules';
import type { Citizen, Plan } from '../engine/types';
import { reducer, type Action } from '../state';
import { useDnd, useDrag, useDrop, type Payload, type Resolution } from '../dnd';
import { Icon, StatusChip, riskBg } from './common';

export function SeasonView({ plan, dispatch, onOpenDay }: { plan: Plan; dispatch: (a: Action) => void; onOpenDay: (day: number) => void }) {
  const { t } = useI18n();
  const today = plan.town.day;
  const days = seasonDays(plan);
  const from = days[0], to = days[days.length - 1];
  const setRange = (f: number, tt: number) => {
    const nf = Math.max(today, Math.floor(f) || today);
    dispatch({ type: 'seasonRange', from: nf, to: Math.min(nf + SEASON_MAX_DAYS - 1, Math.max(nf, Math.floor(tt) || nf)) });
  };
  // paint mode: press on a cell, then drag across the row to set or clear several days
  const paint = useRef<{ on: boolean } | null>(null);
  const [, force] = useState(0);
  useEffect(() => {
    const up = () => { paint.current = null; force((x) => x + 1); };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);
  const toggle = (citizenId: string, day: number, on: boolean) => {
    if (day === today) dispatch(on ? { type: 'addWatcher', citizenId } : { type: 'removeWatcher', citizenId });
    else dispatch({ type: 'toggleSeason', citizenId, day, on });
  };

  const citizens = plan.citizens;
  // each day's plan (bank left, carried items…), computed once per change and only for the days asked
  const viewOf = useMemo(() => {
    const cache = new Map<number, Plan>();
    return (d: number) => cache.get(d) ?? cache.set(d, planForDay(plan, d)).get(d)!;
  }, [plan]);
  return (
    <div>
      <section className="gw-cell" aria-labelledby="season-h">
        <h2 id="season-h" className="gw-h">{t('seasonTitle')}</h2>
        <p className="muted" style={{ marginTop: 0 }}>{t('seasonHint')}</p>
        <SurvivalBlock plan={plan} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end', marginBottom: 10 }}>
          <label className="field">{t('seasonFrom')}
            <input type="number" min={today} value={from} style={{ width: 90 }} onChange={(e) => setRange(Number(e.target.value), to)} />
          </label>
          <label className="field">{t('seasonTo')}
            <input type="number" min={from} max={from + SEASON_MAX_DAYS - 1} value={to} style={{ width: 90 }} onChange={(e) => setRange(from, Number(e.target.value))} />
          </label>
          {[7, 14, 30].map((n) => (
            <button key={n} type="button" className="gw-btn small" onClick={() => setRange(from, from + n - 1)}>{t('seasonNDays', { n })}</button>
          ))}
          <span className="muted">{t('seasonRangeHint', { max: SEASON_MAX_DAYS })}</span>
        </div>
        <div className="season-wrap">
          <table className="season">
            <thead>
              <tr>
                <th />
                {days.map((d) => (
                  <th key={d} scope="col" className={(plan.scenarios?.[d]?.list.length ?? 0) > 1 ? 'has-scen' : undefined}>
                    <button type="button" className="day-link" title={t('openDay', { n: d })} onClick={() => onOpenDay(d)}>
                      {t('day')} {d}{d === today ? <><br />{t('today')}</> : null}
                      {(plan.scenarios?.[d]?.list.length ?? 0) > 1 && (
                        <><br /><small className="sc">{t('scenariosN', { n: plan.scenarios![d].list.length })}</small></>
                      )}
                    </button>
                    {(plan.scenarios?.[d]?.list.length ?? 0) > 1 && <ScenarioPick plan={plan} day={d} dispatch={dispatch} />}
                  </th>
                ))}
                <th scope="col">{t('plannedWatches')}</th>
              </tr>
            </thead>
            <tbody>
              {citizens.map((c) => {
                const cells = projectSeason(plan, c, days);
                const planned = cells.filter((x) => x.watching).length;
                return (
                  <tr key={c.id}>
                    <th scope="row" className="who"><img className="icon" src={img.profession(c.profession)} alt="" /> {c.name}</th>
                    {cells.map((cell) => (
                      <PlanCell key={cell.day} plan={plan} c={c} cell={cell} viewOf={viewOf} paint={paint} toggle={toggle} />
                    ))}
                    <td style={{ textAlign: 'center', fontWeight: 900 }}>{planned}</td>
                  </tr>
                );
              })}
            </tbody>
            <DayTotals plan={plan} days={days} dispatch={dispatch} />
            <StockRows plan={plan} days={days} />
          </table>
        </div>
      </section>
    </div>
  );
}

/** Pops up over a day header that has several scenarios: pick the one the watch plan uses. */
function ScenarioPick({ plan, day, dispatch }: { plan: Plan; day: number; dispatch: (a: Action) => void }) {
  const { t } = useI18n();
  const set = plan.scenarios![day];
  return (
    <div className="scen-pop" role="radiogroup" aria-label={`${t('scenarios')} · ${t('day')} ${day}`}>
      <div className="h">{t('scenarioActive')}</div>
      {set.list.map((s, i) => {
        const n = i === set.active ? planForDay(plan, day).watch.length : s.watch.length;
        return (
          <button key={i} type="button" role="radio" aria-checked={i === set.active} className={i === set.active ? 'on' : ''}
            onClick={() => dispatch({ type: 'scenarioSwitch', day, index: i })}>
            <span className="dot" aria-hidden>{i === set.active ? '●' : '○'}</span>{s.name}<span className="n">{n}<img className="icon" src={img.icon('small_human')} alt={t('sumWatchers')} /></span>
          </button>
        );
      })}
    </div>
  );
}

/** Under the grid, per day: attack and town defense (editable), what the watch must stop, and how the plan does. */
function DayTotals({ plan, days, dispatch }: { plan: Plan; days: number[]; dispatch: (a: Action) => void }) {
  const { t, lang } = useI18n();
  const today = plan.town.day;
  const per = days.map((d) => {
    const v = planForDay(plan, d);
    return { d, town: v.town, tot: computeWatch(v), own: d <= today ? null : plan.dayTown?.[d] };
  });
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const deaths = (x: number) => x.toFixed(2).replace('.', lang === 'fr' ? ',' : '.');
  const row = (label: string, icon: string | null, cell: (p: (typeof per)[number]) => ReactNode, cls = '') => (
    <tr className={`tot ${cls}`}>
      <th scope="row" className="who">{icon && <Icon name={icon} />}{label}</th>
      {per.map((p) => <td key={p.d}>{cell(p)}</td>)}
      <td />
    </tr>
  );
  return (
    <tbody className="totals">
      {row(t('sumAttack'), 'small_zombie', (p) => {
        const s = attackRange(p.d);
        const typed = p.d <= today || p.own?.attackMax !== undefined;
        return (
          <input className={`input ${typed ? '' : 'sugg'}`} type="number" min={0} value={p.town.attackMax}
            title={`${t('attackSugg')} : ${s.min}–${s.max}${typed ? '' : ` · ${t('attackSuggNote')}`}`}
            aria-label={`${t('sumAttack')} · ${t('day')} ${p.d}`}
            onChange={(e) => dispatch({ type: 'dayTown', day: p.d, patch: { attackMax: num(e.target.value) } })} />
        );
      }, 'edit')}
      {row(t('sumTownDef'), 'small_def', (p) => {
        const typed = p.d <= today || p.own?.townDef !== undefined;
        return (
          <input className={`input ${typed ? '' : 'sugg'}`} type="number" min={0} value={p.town.townDef}
            title={typed ? undefined : t('townDefKept')} aria-label={`${t('sumTownDef')} · ${t('day')} ${p.d}`}
            onChange={(e) => dispatch({ type: 'dayTown', day: p.d, patch: { townDef: num(e.target.value) } })} />
        );
      }, 'edit')}
      {row(t('dump'), 'small_def', (p) => (
        <input className="input" type="number" min={0} value={p.town.dump || ''} placeholder="0" title={t('dumpHint')}
          aria-label={`${t('dump')} · ${t('day')} ${p.d}`}
          onChange={(e) => dispatch({ type: 'dayTown', day: p.d, patch: { dump: num(e.target.value) } })} />
      ), 'edit')}
      {row(t('sumNeed'), 'small_zombie', (p) => <b style={{ color: 'var(--warn)' }}>{p.tot.need}</b>)}
      {row(t('sumWatch'), 'small_def', (p) => <b>{p.tot.total}</b>)}
      {row(t('leftToCover'), null, (p) => {
        const left = p.tot.need - p.tot.total;
        return (
          <b className="left" style={{ background: left > 0 ? 'var(--bad)' : '#2f6b3a' }} title={left > 0 ? t('leftMissing') : t('leftOk')}>
            {left > 0 ? left : '✓'}
          </b>
        );
      })}
      {row(t('sumWatchers'), 'small_human', (p) => <>{p.tot.count}<small>/{p.tot.cap}</small></>)}
      {row(t('sumDeaths'), 'death', (p) => deaths(p.tot.expectedDeaths))}
    </tbody>
  );
}

/** Wraps a change on a given day (tonight's actions are played directly by the reducer). */
const onDay = (day: number, action: Action): Action => ({ type: 'onDay', day, action });

/**
 * Everything that lowers the death chance on the watch: survival statuses, and the bank's items that do. Drag one
 * onto a watch cell to give it to that watcher that day; drag it from a cell back here to take it away.
 */
function SurvivalBlock({ plan }: { plan: Plan }) {
  const { t, L, lang } = useI18n();
  const drop = useDrop('survival', (p): Resolution => {
    if (p.kind === 'citizen' || p.day === undefined) return null;
    if (p.kind === 'status' && p.from !== 'palette') return onDay(p.day, { type: 'removeStatus', citizenId: p.from.citizenId, status: p.status });
    if (p.kind === 'item' && p.from.kind === 'watcher') return onDay(p.day, { type: 'moveItem', itemId: p.itemId, from: p.from, to: { kind: 'bank' } });
    return null;
  });
  const items = GAME.items.filter((it) => it.survival > 0).sort((a, b) => b.survival - a.survival || L(a.label).localeCompare(L(b.label)));
  // stock behind a status: alcohol for Ivre, steaks for the doped guard dog
  const stockOf = (s: string) => [...RESOURCES.values()].find((r) => r.kind === 'boost' && r.status === s);
  return (
    <div className={`survival ${drop.isOver ? 'drop-over' : drop.canDrop ? 'drop-ok' : ''}`} {...drop.props}>
      <div className="survival-h">
        <Icon name="small_human" />{t('survivalTitle')}
        <span className="note">{t('survivalHint')}</span>
      </div>
      <div className="survival-list">
        {SURVIVAL_STATUSES.map((s) => (
          <span key={s} className="surv-st">
            <StatusChip id={s} payload={{ kind: 'status', status: s, from: 'palette' }} />
            {stockOf(s) && (
              <small className="surv-stock" title={L(stockOf(s)!.label)}>
                <img src={img.item(stockOf(s)!)} alt={L(stockOf(s)!.label)} />×{plan.stock?.[stockOf(s)!.id] ?? 0}
              </small>
            )}
          </span>
        ))}
        {items.map((it) => <SurvivalItem key={it.id} id={it.id} n={plan.bank[it.id] ?? 0} label={`${L(it.label)} (${lang === 'fr' ? '−' : '-'}${it.survival}${lang === 'fr' ? ' ' : ''}%${it.stack ? '/u' : ''})`} />)}
      </div>
    </div>
  );
}

function SurvivalItem({ id, n, label }: { id: string; n: number; label: string }) {
  const it = ITEMS.get(id)!;
  const drag = useDrag({ kind: 'item', itemId: id, from: { kind: 'bank' } }, n > 0);
  return (
    <span className={`surv-it ${n > 0 ? '' : 'none'} ${drag.active ? 'is-dragged' : ''}`} title={label} {...drag.props}>
      <img src={img.item(it)} alt={label} /><small>×{n}</small>
    </span>
  );
}

/** One citizen × day cell: click / drag across to plan watches; drop survival statuses and items on watch cells. */
function PlanCell({ plan, c, cell, viewOf, paint, toggle }: {
  plan: Plan; c: Citizen; cell: SeasonCell; viewOf: (d: number) => Plan;
  paint: RefObject<{ on: boolean } | null>; toggle: (citizenId: string, day: number, on: boolean) => void;
}) {
  const { t, lang } = useI18n();
  const { picked } = useDnd();
  const d = cell.day;
  const drop = useDrop(`cell:${c.id}:${d}`, (p): Resolution => {
    if (p.kind === 'citizen') return null;
    if (!cell.watching) return { refuse: 'refuse_rest' };
    if (p.kind === 'status') {
      if (p.from !== 'palette') return null;
      const why = statusRefusal(cell.statuses, p.status);
      return why ? { refuse: why } : onDay(d, { type: 'addStatus', citizenId: c.id, status: p.status });
    }
    const it = ITEMS.get(p.itemId);
    if (!it) return null;
    if (p.from.kind === 'watcher') {
      // moving between watchers only within the same day
      if (p.day !== d || p.from.citizenId === c.id) return null;
    } else if ((bankLeft(viewOf(d))[p.itemId] ?? 0) <= 0) return { refuse: 'refuse_none' };
    const v = viewOf(d);
    const why = canCarry(cell.items, it, (v.citizens.find((x) => x.id === c.id) ?? c).slots);
    if (why) return { refuse: why };
    return onDay(d, { type: 'moveItem', itemId: p.itemId, from: p.from, to: { kind: 'watcher', citizenId: c.id } });
  });
  // preview of what the hovered drop changes on this cell's death chance
  let badge: { text: string; no?: boolean } | null = null;
  if (drop.isOver && drop.res) {
    if ('refuse' in drop.res) badge = { text: t(drop.res.refuse), no: true };
    else {
      const after = projectSeason(reducer(plan, drop.res), c, [d])[0]?.death ?? cell.death;
      badge = { text: `${fmtSigned(Math.round((after - cell.death) * 100) / 100)}${lang === 'fr' ? ' ' : ''}%` };
    }
  }
  return (
    <td
      className={`cell ${cell.watching ? 'on' : 'rest'} ${drop.isOver ? 'drop-over' : drop.canDrop ? 'drop-ok' : ''}`}
      style={{ background: riskBg(cell.death) }}
      role="checkbox"
      aria-checked={cell.watching}
      tabIndex={0}
      aria-label={`${c.name}, ${t('day')} ${d}: ${fmtPct(lang, cell.death)}`}
      title={watchesLabel(t, cell.pastWatches)}
      {...drop.props}
      onPointerDown={(e) => { if (picked) return; e.preventDefault(); paint.current = { on: !cell.watching }; toggle(c.id, d, !cell.watching); }}
      onPointerEnter={() => { if (paint.current && cell.watching !== paint.current.on) toggle(c.id, d, paint.current.on); }}
      onKeyDown={(e) => { if (!picked && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); toggle(c.id, d, !cell.watching); } }}
    >
      {badge && <div className={`preview-badge ${badge.no ? 'no' : ''}`}>{badge.text}</div>}
      {cell.watching
        ? <>{fmtPct(lang, cell.death)}<CellItems citizenId={c.id} day={d} items={cell.items} statuses={cell.statuses} /></>
        : <>{t('rest')}<br />{fmtPct(lang, cell.death)}</>}
    </td>
  );
}

/**
 * What a watcher has that day, as icons (like the letter codes of a spreadsheet plan): first every status and
 * item that lowers the death chance (all of them, highlighted), then the other items carried, dimmed. Each can be
 * dragged to another watcher that day, or back to the survival block to take it away.
 */
function CellItems({ citizenId, day, items, statuses }: { citizenId: string; day: number; items: Record<string, number>; statuses: string[] }) {
  const { L } = useI18n();
  const good = statuses.map((id) => STATUSES.get(id)).filter((s) => s && s.death < 0).map((s) => s!);
  const list = Object.entries(items).filter(([id, n]) => n > 0 && ITEMS.has(id))
    .map(([id, n]) => ({ it: ITEMS.get(id)!, n }))
    .sort((a, b) => b.it.survival * b.n - a.it.survival * a.n);
  if (!good.length && !list.length) return null;
  const pct = (v: number) => `${v > 0 ? '+' : '−'}${Math.abs(v)} %`;
  const tip = [
    ...good.map((s) => `${L(s.label)} (${pct(s.death)})`),
    ...list.map(({ it, n }) => `${L(it.label)}${n > 1 ? ` ×${n}` : ''}${it.survival > 0 ? ` (${pct(-it.survival * (it.stack ? n : 1))})` : ''}`),
  ].join(', ');
  return (
    <span className="cell-items" title={tip}>
      {good.map((s) => (
        <CellIcon key={s.id} className="surv" payload={{ kind: 'status', status: s.id, from: { citizenId }, day }}>
          <img src={img.status(s.id)} alt={L(s.label)} />
        </CellIcon>
      ))}
      {list.map(({ it, n }) => (
        <CellIcon key={it.id} className={it.survival > 0 ? 'surv' : 'other'} payload={{ kind: 'item', itemId: it.id, from: { kind: 'watcher', citizenId }, day }}>
          <img src={img.item(it)} alt={L(it.label)} />{n > 1 && <small>{n}</small>}
        </CellIcon>
      ))}
    </span>
  );
}

/**
 * Stock at the start of each day, worst case: single-use items carried are destroyed, emptied weapons take a
 * battery / water ration. Only what the shown days use (and the reload stock) is listed.
 */
function StockRows({ plan, days }: { plan: Plan; days: number[] }) {
  const { t, L } = useI18n();
  const states = new Map(dayStates(plan, days[days.length - 1]).map((s) => [s.day, s]));
  const shown = days.map((d) => states.get(d)!);
  const usedIds = new Set(shown.flatMap((s) => [...Object.keys(s.used), ...Object.keys(s.short)]));
  // batteries, water, alcohol and drugs are always listed; items only when the shown days use them
  const res = [...RESOURCES.values()];
  const items = [...usedIds].filter((id) => ITEMS.has(id)).sort((a, b) => {
    const tot = (id: string) => shown.reduce((n, s) => n + (s.used[id] ?? 0), 0);
    return tot(b) - tot(a) || a.localeCompare(b);
  });
  const rows = [...res.map((r) => ({ id: r.id, proto: r, from: 'stock' as const })), ...items.map((id) => ({ id, proto: ITEMS.get(id)!, from: 'bank' as const }))];
  return (
    <tbody className="stock">
      <tr className="stock-h">
        <th scope="row" className="who">{t('stockTitle')}</th>
        <td colSpan={days.length + 1} className="muted">{!plan.town.armory && t('consNoArmory')}</td>
      </tr>
      {rows.length === 0 && <tr><th className="who" /><td colSpan={days.length + 1} className="muted">{t('stockNone')}</td></tr>}
      {rows.map(({ id, proto, from }) => (
        <tr key={id}>
          <th scope="row" className="who" title={'members' in proto && proto.members ? `${L(proto.label)} : ${proto.members.map((m) => L(m.label)).join(', ')}` : L(proto.label)}>
            <img className="icon" src={img.item(proto)} alt="" /> <span className="nm">{L(proto.label)}</span>
          </th>
          {shown.map((s) => {
            const have = (from === 'stock' ? s.stock[id] : s.bank[id]) ?? 0;
            const use = s.used[id] ?? 0;
            const short = from === 'bank' ? s.short[id] ?? 0 : Math.max(0, use - have);
            return (
              <td key={s.day} className={`st ${short ? 'short' : have === 0 ? 'zero' : ''}`}
                title={short ? t('stockShort', { n: short }) : use ? t('stockUse', { n: use }) : undefined}>
                {have}{use > 0 && <small> −{Math.min(use, have)}</small>}
              </td>
            );
          })}
          <td />
        </tr>
      ))}
    </tbody>
  );
}

function CellIcon({ className, payload, children }: { className: string; payload: Payload; children: ReactNode }) {
  const drag = useDrag(payload);
  // don't let the cell take the press as a watch toggle
  return (
    <span className={`${className} ${drag.active ? 'is-dragged' : ''}`} {...drag.props} onPointerDown={(e) => e.stopPropagation()}>
      {children}
    </span>
  );
}
