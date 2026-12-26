import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { BUILDINGS, GAME, ITEMS, RESOURCES, STATUSES, img, type ItemProto } from '../data/game';
import { fmtChance, fmtDeaths, fmtPct, fmtSigned, useI18n, watchesLabel, type Key } from '../i18n';
import {
  BATH, BUILD_STEP, BUILD_STEPS, SEASON_MAX_DAYS, attackRange, currentDay, unknownAttack, isBuilt, type BuildStep, bankLeft, bankable, canCarry, personalRefusal, carriedOf, drawRoom, computeWatch, computeWatcher, dayStates, planForDay, projectSeason,
  reserveAt, seasonDays, STATE_STATUSES, statusRefusal, watchKey, type DayState, type SeasonCell,
} from '../engine/rules';
import type { Citizen, Held, Plan, TownFile } from '../engine/types';
import { composePlan, giveHeavy, reducer, transferStatus, type Action } from '../state';
import { useDnd, useDrag, useDrop, type Payload, type Resolution } from '../dnd';
import { Icon, riskBg, showBlocked } from './common';
import { BankHeld, GroupTitle, ItemStats, SubTitle, groupItems } from './Bank';
import { SurvivalBlock, onDay } from './Survival';
import { readChance, readSeasonSort, writeChance, writeSeasonSort, type ChanceMode, type CitizenSort } from '../settings';

export function SeasonView({ plan, file, dispatch, onOpenDay, api }: {
  plan: Plan; file: TownFile; dispatch: (a: Action) => void; onOpenDay: (day: number) => void;
  /** synced from MyHordes: the game gives the current day, no box to type it */
  api: boolean;
}) {
  const { t } = useI18n();
  const today = plan.town.day;
  const cur = currentDay(plan);
  const days = seasonDays(plan);
  // the table opens on the current day: first column after the names, the days before it a scroll to the left
  const wrapRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const table = wrap?.querySelector<HTMLElement>('table.season');
    const th = wrap?.querySelector<HTMLElement>(`tr.days th[data-day="${cur}"]`);
    const names = wrap?.querySelector<HTMLElement>('tr.days th:first-child');
    if (!wrap || !table) return;
    table.style.borderRight = '';
    table.style.width = '';
    if (!th || !names) return;
    // from where things are on screen (the corner is sticky: its offsetLeft moves with the scroll); 3: border-spacing
    const left = wrap.scrollLeft + th.getBoundingClientRect().left - names.getBoundingClientRect().right - 3;
    // a table too narrow for that: empty room after its last day (its columns keep their width), so the current day
    // can still come first
    const short = left - (wrap.scrollWidth - wrap.clientWidth);
    if (short > 0) {
      table.style.width = `${table.offsetWidth + short}px`;
      table.style.borderRight = `${short}px solid transparent`;
    }
    wrap.scrollLeft = left;
  }, [cur, days[0], days.length]);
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

  const [chance, setChanceState] = useState(readChance);
  const setChance = (m: ChanceMode) => { setChanceState(m); writeChance(m); };
  const [sort, setSortState] = useState(readSeasonSort);
  const setSort = (s: CitizenSort[]) => { setSortState(s); writeSeasonSort(s); };
  const citizens = useMemo(() => sortCitizens(plan, sort), [plan, sort]);
  // each day's plan (bank left, carried items…), computed once per change and only for the days asked
  const viewOf = useMemo(() => {
    const cache = new Map<number, Plan>();
    return (d: number) => cache.get(d) ?? cache.set(d, planForDay(plan, d)).get(d)!;
  }, [plan]);
  // the survival block shows the day under the mouse (any element with data-day), kept once the mouse leaves it
  const [hoverDay, setHoverDay] = useState<number | null>(null);
  const bandDay = hoverDay !== null && days.includes(hoverDay) ? hoverDay : days.includes(cur) ? cur : days[0];
  const onDayOver = (e: React.MouseEvent) => {
    const d = (e.target as HTMLElement).closest?.('[data-day]')?.getAttribute('data-day');
    if (d) setHoverDay(Number(d));
  };
  const pinRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLTableSectionElement>(null);
  // the pinned survival block leaves with the last citizen row: once that row reaches its bottom edge, it slides up
  useEffect(() => {
    const pin = pinRef.current, rows = rowsRef.current;
    if (!pin || !rows) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = parseFloat(getComputedStyle(pin).top) || 0;
      const shift = Math.min(0, rows.getBoundingClientRect().bottom - (top + pin.offsetHeight));
      pin.style.transform = shift ? `translateY(${shift}px)` : '';
    };
    const later = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', later, { passive: true });
    window.addEventListener('resize', later);
    const ro = new ResizeObserver(later);
    ro.observe(rows);
    ro.observe(pin);
    return () => { window.removeEventListener('scroll', later); window.removeEventListener('resize', later); ro.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, []);
  return (
    <div onMouseOver={onDayOver}>
      <section className="gw-cell" aria-labelledby="season-h">
        <h2 id="season-h" className="gw-h">{t('seasonTitle')}</h2>
        {!api && <CurrentDay plan={plan} dispatch={dispatch} />}
        <PlanBar file={file} days={days} dispatch={dispatch} />
        {/* pinned under the menu bar while citizen rows are on screen: its items and statuses stay at hand to drag */}
        <div className="season-pin" ref={pinRef}><SurvivalBlock plan={viewOf(bandDay)} day={bandDay} left states showDay town /></div>
        <SortBar sort={sort} setSort={setSort} />
        <div className="season-box">
        <ScrollHints wrapRef={wrapRef} />
        <div className="season-wrap" ref={wrapRef}>
          <table className="season">
            <thead>
              <tr className="days">
                <th className="corner"><ChanceToggle mode={chance} set={setChance} /></th>
                {days.map((d) => (
                  <th key={d} scope="col" data-day={d}
                    className={[(plan.scenarios?.[d]?.list.length ?? 0) > 1 ? 'has-scen' : '', d < cur ? 'past' : ''].filter(Boolean).join(' ') || undefined}>
                    <button type="button" className="day-link" title={[d < cur ? t('pastDayTip') : null, t('openDay', { n: d })].filter(Boolean).join(' · ')} onClick={() => onOpenDay(d)}>
                      {t('day')} {d}{d === cur ? <><br />{t('today')}</> : d < cur ? <><br /><small className="past-tag">{t('pastDay')}</small></> : null}
                      {(plan.scenarios?.[d]?.list.length ?? 0) > 1 && (
                        <><br /><small className="sc">{t('scenariosN', { n: plan.scenarios![d].list.length })}</small></>
                      )}
                    </button>
                    {(plan.scenarios?.[d]?.list.length ?? 0) > 1 && <ScenarioPick plan={plan} day={d} dispatch={dispatch} />}
                  </th>
                ))}
                <th scope="col">{t('plannedWatches')}</th>
              </tr>
              <BuildRow plan={plan} days={days} dispatch={dispatch} />
            </thead>
            <tbody className="citizens" ref={rowsRef}>
              {citizens.map((c) => {
                const cells = projectSeason(plan, c, days);
                const planned = cells.filter((x) => x.watching).length;
                return (
                  <tr key={c.id}>
                    <th scope="row" className="who">
                      <span className="who-in">
                        <img className="icon" src={img.profession(c.profession)} alt="" />
                        <span className="who-col"><span className="nm">{c.name}</span><Skills c={c} /></span>
                      </span>
                    </th>
                    {cells.map((cell) => (
                      <PlanCell key={cell.day} plan={plan} c={c} cell={cell} viewOf={viewOf} paint={paint} toggle={toggle} chance={chance} />
                    ))}
                    <td className="planned">{planned}</td>
                  </tr>
                );
              })}
            </tbody>
            <DayTotals plan={plan} days={days} dispatch={dispatch} />
            <ArmsRows plan={plan} days={days} dispatch={dispatch} />
          </table>
        </div>
        </div>
      </section>
    </div>
  );
}

/**
 * Arrows over the table's edges, on each side where columns are hidden (the left one right after the frozen names):
 * they stay in the middle of the screen while the page scrolls, and a click brings the hidden columns in.
 */
function ScrollHints({ wrapRef }: { wrapRef: RefObject<HTMLDivElement | null> }) {
  const { t } = useI18n();
  const [hint, setHint] = useState({ left: false, right: false, names: 0 });
  useEffect(() => {
    const wrap = wrapRef.current, table = wrap?.querySelector('table.season');
    if (!wrap || !table) return;
    const update = () => {
      const box = wrap.getBoundingClientRect();
      const head = table.querySelector('tr.days');
      const names = Math.round((head?.firstElementChild?.getBoundingClientRect().right ?? box.left) - box.left);
      // the last column rather than the scroll width: the table can end with empty room (see the opening scroll)
      const end = head?.lastElementChild?.getBoundingClientRect().right ?? box.right;
      const left = wrap.scrollLeft > 4, right = end > box.right + 4;
      setHint((h) => (h.left === left && h.right === right && h.names === names ? h : { left, right, names }));
    };
    update();
    wrap.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(wrap);
    ro.observe(table);
    return () => { wrap.removeEventListener('scroll', update); ro.disconnect(); };
  }, [wrapRef]);
  const go = (dir: 1 | -1) => {
    const wrap = wrapRef.current;
    if (wrap) wrap.scrollBy({ left: dir * Math.max(80, (wrap.clientWidth - hint.names) * 0.8), behavior: 'smooth' });
  };
  return (
    <>
      {hint.left && (
        <div className="scroll-hint left" style={{ left: hint.names }}>
          <button type="button" title={t('scrollLeft')} aria-label={t('scrollLeft')} onClick={() => go(-1)}>‹</button>
        </div>
      )}
      {hint.right && (
        <div className="scroll-hint right">
          <button type="button" title={t('scrollRight')} aria-label={t('scrollRight')} onClick={() => go(1)}>›</button>
        </div>
      )}
    </>
  );
}

/** Without the API: the day the town is at, typed (the plan's start day at the earliest). */
function CurrentDay({ plan, dispatch }: { plan: Plan; dispatch: (a: Action) => void }) {
  const { t } = useI18n();
  return (
    <label className="current-day">{t('currentDay')}
      <input className="input" type="number" min={plan.town.day} value={currentDay(plan)}
        onChange={(e) => e.target.value !== '' && dispatch({ type: 'currentDay', day: Number(e.target.value) })} />
    </label>
  );
}

const SORTS: CitizenSort[] = ['name', 'survival', 'job'];
const byName = (a: Citizen, b: Citizen) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

/** The plan's citizens ordered by the chosen criteria, in turn; ties keep the town's order. */
function sortCitizens(plan: Plan, sort: CitizenSort[]): Citizen[] {
  if (!sort.length) return plan.citizens;
  // base survival: tonight's death chance with no item and no status (fatigue, job, skills, baths)
  const death = new Map(plan.citizens.map((c) => [c.id, computeWatcher({ ...c, statuses: [] }, {}, plan.town).death]));
  const job = (c: Citizen) => { const i = GAME.professions.findIndex((p) => p.id === c.profession); return i < 0 ? Infinity : i; };
  const cmp: Record<CitizenSort, (a: Citizen, b: Citizen) => number> = {
    name: byName,
    survival: (a, b) => death.get(a.id)! - death.get(b.id)!,
    job: (a, b) => job(a) - job(b),
  };
  return [...plan.citizens].sort((a, b) => { for (const k of sort) { const d = cmp[k](a, b); if (d) return d; } return 0; });
}

/** Sort criteria: click one to add it after the others, click it again to drop it. */
/** Death chance or survival chance in the plan's cells. */
function ChanceToggle({ mode, set }: { mode: ChanceMode; set: (m: ChanceMode) => void }) {
  const { t } = useI18n();
  return (
    <span className="chance-toggle" role="group" aria-label={t('chanceShow')} title={t('chanceHint')}>
      {(['death', 'survival'] as const).map((m) => (
        <button key={m} type="button" className={`gw-btn small ${mode === m ? 'on' : ''}`} aria-pressed={mode === m} onClick={() => set(m)}>
          {t(m === 'death' ? 'chanceDeath' : 'chanceSurvival')}
        </button>
      ))}
    </span>
  );
}

/**
 * A cell's chance as shown: death or survival. Past 0 or 100 % it is shown as it is, flagged: below 0 % death (over
 * 100 % survival) the survival items are partly wasted; over 100 % death it is a death for sure.
 */
function useChance(mode: ChanceMode) {
  const { t, lang } = useI18n();
  return (cell: SeasonCell) => {
    const raw = Math.round((mode === 'death' ? cell.deathRaw : 100 - cell.deathRaw) * 100) / 100;
    const text = fmtPct(lang, raw).replace('-', '−');
    const n = Math.round(Math.abs(cell.deathRaw < 0 ? cell.deathRaw : cell.deathRaw - 100) * 100) / 100;
    const out = cell.deathRaw < 0 ? t('chanceWaste', { n }) : cell.deathRaw > 100 ? t('chanceSure', { n }) : null;
    return { raw, text, out };
  };
}

function SortBar({ sort, setSort }: { sort: CitizenSort[]; setSort: (s: CitizenSort[]) => void }) {
  const { t } = useI18n();
  return (
    <div className="sortbar" role="group" aria-label={t('sortBy')} title={t('sortHint')}>
      <span className="lbl">{t('sortBy')}</span>
      {SORTS.map((k) => {
        const rank = sort.indexOf(k);
        return (
          <button key={k} type="button" className={`gw-btn small ${rank >= 0 ? 'on' : ''}`} aria-pressed={rank >= 0}
            title={k === 'survival' ? t('sort_survivalTitle') : undefined}
            onClick={() => setSort(rank >= 0 ? sort.filter((x) => x !== k) : [...sort, k])}>
            {rank >= 0 && <span className="rank">{rank + 1}</span>}{t(`sort_${k}`)}
          </button>
        );
      })}
      {sort.length > 0 && <button type="button" className="gw-link" onClick={() => setSort([])}>{t('sortReset')}</button>}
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
  const cur = currentDay(plan);
  const per = days.map((d) => {
    const v = planForDay(plan, d);
    return { d, town: v.town, tot: computeWatch(v), own: d <= today ? null : plan.dayTown?.[d] };
  });
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const row = (label: string, icon: string | null, cell: (p: (typeof per)[number]) => ReactNode, cls = '') => (
    <tr className={`tot ${cls}`}>
      <th scope="row" className="who"><span className="who-box">{icon && <Icon name={icon} />}{label}</span></th>
      {per.map((p) => <td key={p.d} className={p.d < cur ? 'past' : undefined}>{cell(p)}</td>)}
      <td />
    </tr>
  );
  return (
    <tbody className="totals">
      <tr className="band">
        <th colSpan={days.length + 2}><span className="cat"><Icon name="small_zombie" />{t('totalsTitle')}</span></th>
      </tr>
      {row(t('sumAttack'), 'small_zombie', (p) => {
        const s = attackRange(p.d);
        const typed = p.d <= today || p.own?.attackMax !== undefined;
        const u = unknownAttack(plan.town, p.d);
        return (
          <input className={`input ${typed ? '' : 'sugg'}`} type="number" min={0} value={p.town.attackMax}
            title={`${t('attackSugg')} : ${s.min}–${s.max}${typed ? '' : ` · ${t('attackUsed')} : ${u.min}–${u.max} · ${t('attackSuggNote')}`}`}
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
      {row(t('sumWatch'), 'small_def', (p) => <b title={p.tot.undealt ? t('watchUndealt', { n: p.tot.undealt }) : undefined}>{p.tot.total}</b>)}
      {row(t('leftToCover'), null, (p) => {
        const left = p.tot.need - p.tot.total;
        return (
          <b className="left" style={{ background: left > 0 ? 'var(--bad)' : '#2f6b3a' }}
            title={left > 0 ? t('leftMissing') : left < 0 ? t('leftOver', { n: -left }) : t('leftOk')}>
            {left > 0 ? left : left < 0 ? `✓ +${-left}` : '✓'}
          </b>
        );
      })}
      {row(t('sumWatchers'), 'small_human', (p) => <>{p.tot.count}<small>/{p.tot.cap}</small></>)}
      {row(t('sumDeaths'), 'death', (p) => (
        <span title={t('deathsHint', { n: fmtDeaths(lang, p.tot.expectedDeaths) })}>{fmtChance(lang, p.tot.anyDeath)} <small>({fmtDeaths(lang, p.tot.expectedDeaths)})</small></span>
      ))}
    </tbody>
  );
}


/** One citizen × day cell: click / drag across to plan watches; drop survival statuses and items on watch cells. */
function PlanCell({ plan, c, cell, viewOf, paint, toggle, chance }: {
  plan: Plan; c: Citizen; cell: SeasonCell; viewOf: (d: number) => Plan;
  paint: RefObject<{ on: boolean } | null>; toggle: (citizenId: string, day: number, on: boolean) => void; chance: ChanceMode;
}) {
  const { t, lang } = useI18n();
  const shown = useChance(chance)(cell);
  const { picked } = useDnd();
  const d = cell.day;
  const drop = useDrop(`cell:${c.id}:${d}`, (p): Resolution => {
    if (p.kind === 'citizen' || p.kind === 'build') return null;
    // from another watcher (a cell icon): to someone else, the same day
    const fromWho = p.kind === 'status' ? (p.from === 'palette' ? null : p.from.citizenId) : p.from.kind === 'watcher' ? p.from.citizenId : null;
    if (fromWho !== null && p.day === d && fromWho === c.id) return null;
    // a state (hooked, hangover, ghoul) or the Bassin's bath is not taken for the watch: a resting citizen can get it too
    if (!cell.watching && !(p.kind === 'status' && (STATE_STATUSES.includes(p.status) || p.status === BATH))) return { refuse: 'refuse_rest' };
    if (fromWho !== null && p.day !== d) return { refuse: 'refuse_otherDay' };
    if (p.kind === 'status') {
      if (p.status === BATH && !viewOf(d).town.pool) return { refuse: 'refuse_noPool' };
      const why = statusRefusal(cell.statuses, p.status, c.profession);
      if (why) return { refuse: why };
      return onDay(d, fromWho === null ? { type: 'addStatus', citizenId: c.id, status: p.status } : transferStatus(fromWho, c.id, p.status));
    }
    const it = ITEMS.get(p.itemId);
    if (!it) return null;
    const v = viewOf(d);
    // a personal item (guardian's shield): its owner only
    if (!bankable(p.itemId)) {
      if (p.from.kind === 'watcher') return { refuse: 'refuse_own' };
      const own = personalRefusal(c, cell.items, p.itemId) ?? canCarry(cell.items, it, v.citizens.find((x) => x.id === c.id) ?? c);
      if (own) return { refuse: own };
      return onDay(d, { type: 'moveItem', itemId: p.itemId, from: p.from, to: { kind: 'watcher', citizenId: c.id } });
    }
    // from the day's stock, or (none left there) from what the town can spare
    const spare = v.view?.reserve[p.itemId] ?? 0;
    if (p.from.kind === 'bank' && (bankLeft(v)[p.itemId] ?? 0) + spare <= 0) return { refuse: 'refuse_noSpare' };
    if (p.from.kind === 'city' && spare <= 0) return { refuse: 'refuse_noSpare' };
    const why = canCarry(cell.items, it, v.citizens.find((x) => x.id === c.id) ?? c);
    // a heavy survival item: room is made (their heavy item goes to someone else, or the least useful one goes back)
    const room = why === 'refuse_heavy' && it.survival > 0 ? giveHeavy(v, p.itemId, p.from, c.id) : null;
    if (room) return onDay(d, room);
    if (why) return { refuse: why };
    return onDay(d, { type: 'moveItem', itemId: p.itemId, from: p.from, to: { kind: 'watcher', citizenId: c.id } });
  });
  // preview of what the hovered drop changes on this cell's death chance
  let badge: { text: string; no?: boolean } | null = null;
  if (drop.isOver && drop.res) {
    if ('refuse' in drop.res) badge = { text: t(drop.res.refuse), no: true };
    else {
      // the change of the value shown (survival goes up when death goes down)
      const after = projectSeason(reducer(plan, drop.res), c, [d])[0]?.deathRaw ?? cell.deathRaw;
      const delta = Math.round((after - cell.deathRaw) * (chance === 'death' ? 1 : -1) * 100) / 100;
      badge = { text: `${fmtSigned(delta)}${lang === 'fr' ? ' ' : ''}%` };
    }
  }
  return (
    <td
      className={`cell ${cell.watching ? 'on' : 'rest'} ${d < currentDay(plan) ? 'past' : ''} ${drop.isOver ? 'drop-over' : drop.canDrop ? 'drop-ok' : ''}`}
      data-day={d}
      style={{ background: riskBg(cell.death) }}
      role="checkbox"
      aria-checked={cell.watching}
      tabIndex={0}
      aria-label={`${c.name}, ${t('day')} ${d}${cell.watching ? '' : ` (${t('rest')})`}: ${t(chance === 'death' ? 'chanceDeath' : 'chanceSurvival')} ${shown.text}`}
      title={[cell.watching ? null : t('rest'), watchesLabel(t, cell.pastWatches), shown.out].filter(Boolean).join(' · ')}
      {...drop.props}
      onPointerDown={(e) => { if (picked || e.button !== 0) return; e.preventDefault(); paint.current = { on: !cell.watching }; toggle(c.id, d, !cell.watching); }}
      onPointerEnter={() => { if (paint.current && cell.watching !== paint.current.on) toggle(c.id, d, paint.current.on); }}
      onKeyDown={(e) => { if (!picked && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); toggle(c.id, d, !cell.watching); } }}
    >
      {badge && <div className={`preview-badge ${badge.no ? 'no' : ''}`}>{badge.text}</div>}
      {/* the chance, the icons under it (a resting day is told by its dimmed cell, not by a word) */}
      <span className="cell-in">
        <ChanceText shown={shown} />
        <CellItems citizenId={c.id} day={d} items={cell.watching ? cell.items : {}}
          statuses={cell.watching ? cell.statuses : cell.statuses.filter((s) => STATE_STATUSES.includes(s) || s === BATH)} />
      </span>
    </td>
  );
}

function ChanceText({ shown }: { shown: ReturnType<ReturnType<typeof useChance>> }) {
  return shown.out ? <span className="chance-out">{shown.text}<Icon name="small_warning" /></span> : <>{shown.text}</>;
}

/** A citizen's hero skills, short (S4 for Strategy level 4, E2 for Eifer level 2, Pro for the old pro watchman skill). */
function Skills({ c }: { c: Citizen }) {
  const { t } = useI18n();
  const list = [
    ...(c.strategy >= 0 ? [{ k: `S${c.strategy + 1}`, title: `${t('strategy')} ${c.strategy + 1}` }] : []),
    ...(c.enduring >= 0 ? [{ k: `E${c.enduring + 1}`, title: `${t('enduring')} ${c.enduring + 1}` }] : []),
    ...(c.proLegacy ? [{ k: 'Pro', title: t('proLegacy') }] : []),
  ];
  if (!list.length) return null;
  return <span className="skills">{list.map((s) => <span key={s.k} title={s.title}>{s.k}</span>)}</span>;
}

/**
 * What changes a watcher's death chance that day, as icons (like the letter codes of a spreadsheet plan): the
 * statuses and items that lower it (framed in green), then the hangover / hooked state and the items that raise it
 * (framed in red). On a resting citizen's cell, only the states (hooked, hangover, ghoul) and the Bassin's bath.
 * Other items carried are left out. Each can be dragged to another watcher that day, or back to the survival block
 * to take it away.
 */
function CellItems({ citizenId, day, items, statuses }: { citizenId: string; day: number; items: Record<string, number>; statuses: string[] }) {
  const { t, L } = useI18n();
  // the Bassin's bath (good smell) lowers it through the bath counter and takes away wound and terror
  const good = statuses.map((id) => STATUSES.get(id)).filter((s) => s && (s.death < 0 || s.id === BATH)).map((s) => s!);
  // the states that raise it (hangover, hooked)
  const bad = STATE_STATUSES.filter((id) => statuses.includes(id)).map((id) => STATUSES.get(id)!).filter((s) => s.death > 0);
  const list = Object.entries(items).filter(([id, n]) => n > 0 && (ITEMS.get(id)?.survival ?? 0) !== 0)
    .map(([id, n]) => ({ it: ITEMS.get(id)!, n }))
    .sort((a, b) => b.it.survival * b.n - a.it.survival * a.n);
  if (!good.length && !list.length && !bad.length) return null;
  const pct = (v: number) => `${v > 0 ? '+' : '−'}${Math.abs(v)} %`;
  const tip = [
    ...[...good, ...bad].map((s) => (s.death ? `${L(s.label)} (${pct(s.death)})` : L(s.label))),
    ...list.map(({ it, n }) => `${L(it.label)}${n > 1 ? ` ×${n}` : ''} (${pct(-it.survival * (it.stack ? n : 1))})`),
  ].join(', ') + ` · ${t('rightClickRemove')}`;
  return (
    <span className="cell-items" title={tip}>
      {[...good, ...bad].map((s) => (
        <CellIcon key={s.id} className={s.death < 0 ? 'surv' : 'bad'} payload={{ kind: 'status', status: s.id, from: { citizenId }, day }}>
          <img src={img.status(s.id)} alt={L(s.label)} />
        </CellIcon>
      ))}
      {list.map(({ it, n }) => (
        <CellIcon key={it.id} className={it.survival > 0 ? 'surv' : 'worse'} payload={{ kind: 'item', itemId: it.id, from: { kind: 'watcher', citizenId }, day }}>
          <img src={img.item(it)} alt={L(it.label)} />{n > 1 && <small>{n}</small>}
        </CellIcon>
      ))}
    </span>
  );
}

/**
 * Under the grid, what each day takes from the town's stock (worst case: zombies get past the walls every night), in
 * two sections. Gestion des armes: watch items drawn per day (click: one more, right click: one less, with Shift:
 * 10), under the bank's categories (Encombrants / Autres objets, then Réparable, Rechargeable per resource…); items
 * that behave the same on the watch share a row, which unfolds into one row per item; drawn single-use items are
 * spent that night, the others come back. Consommables: batteries, water, alcohol, drugs and steaks, which go down by what
 * the watch consumes.
 */
function ArmsRows({ plan, days, dispatch }: { plan: Plan; days: number[]; dispatch: (a: Action) => void }) {
  const { t, L } = useI18n();
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const today = plan.town.day;
  const cur = currentDay(plan);
  const data = useMemo(() => {
    const states = dayStates(plan, days[days.length - 1], true);
    const shown = days.map((d) => states[d - today]);
    const cols = shown.map((s) => {
      const carried = carriedOf(s.watch, plan.citizens);
      // drawn for the day, nobody carries it yet
      const undealt = Object.entries(s.drawn).reduce((a, [id, n]) => a + Math.max(0, n - (carried[id] ?? 0)), 0);
      return {
        s, reserve: reserveAt(states, s.day - today), carried, undealt, past: s.day < cur,
        citizens: plan.citizens, room: drawRoom(s.watch, plan.citizens, s.draw),
      };
    });
    // what the town holds or a shown day draws, in the bank's categories; in each, items that behave the same share a
    // row (the key holds the category, so a row never spans two)
    const ids = [...new Set(shown.flatMap((s) => [...Object.keys(s.bank), ...Object.keys(s.draw)]))].filter((id) => ITEMS.has(id));
    const sections = groupItems(ids, plan).map((g) => ({
      kind: g.kind,
      subs: g.subs.map((sub) => {
        const rows = new Map<string, ItemProto[]>();
        for (const it of sub.items) rows.set(watchKey(it), [...(rows.get(watchKey(it)) ?? []), it]);
        return { sub: sub.sub, rows: [...rows.entries()] };
      }),
    }));
    return { cols, sections };
  }, [plan, days, today, cur]);
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  // Distribuer: one button, then a click on the column of the day to hand out (Escape or a right click cancels)
  const [picking, setPicking] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!picking) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setPicking(false); setHover(null); } };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [picking]);
  const dayOf = (el: EventTarget) => { const d = (el as HTMLElement).closest?.('[data-day]')?.getAttribute('data-day'); return d ? Number(d) : null; };
  const pickDay = (e: React.MouseEvent) => {
    if (!picking) return;
    const d = dayOf(e.target);
    if (d === null) return;
    e.stopPropagation();
    e.preventDefault();
    if (!data.cols.some((c) => c.s.day === d && c.undealt > 0)) return;
    dispatch(onDay(d, { type: 'dealOut' }));
    setPicking(false);
    setHover(null);
  };
  const pickCancel = (e: React.MouseEvent) => { if (picking) { e.preventDefault(); e.stopPropagation(); setPicking(false); setHover(null); } };
  // the band stays under the menu bar while its rows scroll by, and leaves with the last one (the table scrolls
  // sideways in its own box, so CSS sticky cannot hold it vertically: its cell is shifted down instead)
  const armsRef = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    const body = armsRef.current;
    const row = body?.querySelector<HTMLTableRowElement>('tr.arms-h');
    const cell = row?.querySelector<HTMLTableCellElement>('th');
    if (!body || !row || !cell) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = document.querySelector('.gw-bar')?.getBoundingClientRect().bottom ?? 0;
      const r = row.getBoundingClientRect();
      const shift = Math.max(0, Math.min(top - r.top, body.getBoundingClientRect().bottom - r.height - r.top));
      cell.style.transform = shift ? `translateY(${shift}px)` : '';
      row.classList.toggle('pinned', shift > 0);
    };
    const later = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', later, { passive: true });
    window.addEventListener('resize', later);
    const ro = new ResizeObserver(later);
    ro.observe(body);
    return () => { window.removeEventListener('scroll', later); window.removeEventListener('resize', later); ro.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, []);
  // while picking, each column says whether it can be handed out, and the hovered one lights up
  const hovered = hover === null ? undefined : data.cols.find((c) => c.s.day === hover);
  const cols: ArmsCol[] = data.cols.map((c) => ({ ...c, pick: !picking ? undefined : c.undealt === 0 ? 'none' : hover === c.s.day ? 'hl' : 'can' }));
  return (
    <>
    <tbody ref={armsRef} className={`stock ${picking ? 'picking' : ''}`} onClickCapture={pickDay} onContextMenuCapture={pickCancel}
      onMouseOver={(e) => setHover(dayOf(e.target))} onMouseLeave={() => setHover(null)}>
      <tr className="band arms-h">
        <th colSpan={days.length + 2}>
          <span className="cat">
            <img className="icon" src={img.item(ITEMS.get('cutcut_#00')!)} alt="" />{t('armsTitle')}
            <button type="button" className={`gw-btn small ${picking ? 'on' : ''}`} title={t('dealHint')} aria-pressed={picking}
              disabled={!picking && !data.cols.some((c) => c.undealt > 0)} onClick={() => { setPicking(!picking); setHover(null); }}>
              ⇩ {picking ? t('dealCancel') : t('dealTitle')}
            </button>
            {picking && <span className="note">{t('dealPick')}</span>}
            {!picking && hovered && (
              // the hovered day's room: items drawn / bag slots, bulky items / bulky slots
              <span className="room-now" title={t('roomTip', hovered.room)}>
                {t('day')} {hovered.s.day}
                <span className={hovered.room.used > hovered.room.slots ? 'over' : ''}>
                  <img className="icon" src={img.item(ITEMS.get('bag_#00')!)} alt="" />{hovered.room.used}/{hovered.room.slots}
                </span>
                <span className={hovered.room.heavy > hovered.room.heavyMax ? 'over' : ''}>
                  <img className="icon" src={img.item(ITEMS.get('bed_#00')!)} alt="" />{hovered.room.heavy}/{hovered.room.heavyMax}
                </span>
              </span>
            )}
            {!picking && !hovered && !plan.town.armory && <span className="note">{t('consNoArmory')}</span>}
          </span>
        </th>
      </tr>
      {data.sections.length === 0 && <tr><th className="who" /><td colSpan={days.length + 1} className="muted">{t('armsNone')}</td></tr>}
      {data.sections.length > 0 && (
        <tr className="room">
          <th scope="row" className="who"><span className="who-box"><img className="icon" src={img.item(ITEMS.get('bag_#00')!)} alt="" /> <span className="nm">{t('roomTitle')}</span></span></th>
          {cols.map(({ s, room, pick, past }) => {
            const over = room.used > room.slots || room.heavy > room.heavyMax || room.bagsOver > 0;
            return (
              <td key={s.day} data-day={s.day} className={`st ${over ? 'short' : room.used === 0 ? 'zero' : ''} ${pick ? `pick-${pick}` : ''} ${past ? 'past' : ''}`} title={t('roomTip', room)}>
                {room.used}<small>/{room.slots}</small>
              </td>
            );
          })}
          <td />
        </tr>
      )}
      {data.sections.flatMap((g) => [
        <tr key={`h${g.kind}`} className="stock-cat top">
          <th colSpan={days.length + 2}><span className="cat"><GroupTitle kind={g.kind} /></span></th>
        </tr>,
        ...g.subs.flatMap((sub) => [
          <tr key={`s${g.kind}${sub.sub}`} className="stock-cat">
            <th colSpan={days.length + 2}><span className="cat"><SubTitle sub={sub.sub} /></span></th>
          </tr>,
          ...sub.rows.flatMap(([k, items]) => {
            const unfold = items.length > 1 && open.has(k);
            return [
              <ArmsRow key={k} items={items} cols={cols} dispatch={dispatch} held={plan.game?.held} fold={items.length > 1 ? { open: unfold, toggle: () => toggle(k) } : undefined} />,
              ...(unfold ? items.map((it) => <ArmsRow key={`${k}:${it.id}`} items={[it]} cols={cols} dispatch={dispatch} held={plan.game?.held} member />) : []),
            ];
          }),
        ]),
      ])}
    </tbody>
    <tbody className="stock cons">
      <tr className="gap" aria-hidden="true"><td colSpan={days.length + 2} /></tr>
      <tr className="stock-cat top">
        <th colSpan={days.length + 2}>
          <span className="cat">
            {RESOURCES.has('pile_#00') && <img className="icon" src={img.item(RESOURCES.get('pile_#00')!)} alt="" />}
            {t('consumablesTitle')}
          </span>
        </th>
      </tr>
      {[...RESOURCES.values()].map((r) => (
        <tr key={r.id}>
          <th scope="row" className="who" title={r.members ? `${L(r.label)} : ${r.members.map((m) => L(m.label)).join(', ')}` : L(r.label)}>
            <span className="who-box"><span className="who-col">
              <span className="who-line"><img className="icon" src={img.item(r)} alt="" /> <span className="nm">{L(r.label)}</span></span>
              {/* with MyHordes: what the game's bank really holds (secondary: the days show the plan's stock) */}
              {plan.game && (
                <span className="stats"><span className="num held" title={t('heldTip')}>{t('heldBank')} {plan.game.stock[r.id] ?? 0}</span></span>
              )}
            </span></span>
          </th>
          {data.cols.map(({ s, past }) => {
            const have = s.stock[r.id] ?? 0;
            const use = s.used[r.id] ?? 0;
            const short = Math.max(0, use - have);
            const free = r.id === 'water_#00' && s.town.valve;
            return (
              <td key={s.day} className={`st ${short ? 'short' : have === 0 ? 'zero' : ''} ${past ? 'past' : ''}`}
                title={short ? t('stockShort', { n: short }) : use ? t('stockUse', { n: use }) : free ? t('valveFree') : undefined}>
                {have}{use > 0 && <small> −{Math.min(use, have)}</small>}
              </td>
            );
          })}
          <td />
        </tr>
      ))}
    </tbody>
    </>
  );
}

type ArmsCol = {
  s: DayState; reserve: Record<string, number>; carried: Record<string, number>;
  /** drawn that day, carried by nobody yet; while picking a day to hand out: can be picked, hovered, nothing to do */
  undealt: number; pick?: 'can' | 'hl' | 'none';
  /** a day before the current one */
  past: boolean;
  /** room left in the watchers' bags that day (drawRoom), and who they are */
  citizens: Citizen[]; room: ReturnType<typeof drawRoom>;
};

/** One row of the arms table: an item, or a group of items that behave the same (summed). */
function ArmsRow({ items, cols, dispatch, held, fold, member }: {
  items: ItemProto[]; cols: ArmsCol[]; dispatch: (a: Action) => void; held?: Record<string, Held>; fold?: { open: boolean; toggle: () => void }; member?: boolean;
}) {
  const { L } = useI18n();
  const sum = (m: Record<string, number>) => items.reduce((n, it) => n + (m[it.id] ?? 0), 0);
  const names = items.map((it) => L(it.label));
  const first = cols[0]?.s;
  const total = cols.reduce((n, c) => n + sum(c.s.draw), 0);
  return (
    <tr className={`arm ${member ? 'member' : ''}`}>
      <th scope="row" className="who" title={items.map((it) => `${L(it.label)} ×${first?.bank[it.id] ?? 0}`).join(', ')}>
        <span className="who-box">
          {fold
            ? <button type="button" className="fold-btn" aria-expanded={fold.open} aria-label={`${fold.open ? '▾' : '▸'} ${names.join(', ')}`} onClick={fold.toggle}>{fold.open ? '▾' : '▸'}</button>
            : member ? <span className="fold-btn" aria-hidden /> : null}
          <span className="who-col">
            <span className="who-line">
              {items.slice(0, 3).map((it) => <img key={it.id} className="icon" src={img.item(it)} alt="" />)}
              <span className="nm">{names[0]}{items.length > 1 && <small> +{items.length - 1}</small>}</span>
            </span>
            {/* the items of a row behave the same, so the first speaks for all (an unfolded member would repeat its
                row's); with MyHordes, what the game's bank holds of them follows */}
            {((!member && first) || held) && (
              <span className="stats">
                {!member && first && <ItemStats it={items[0]} town={first.town} />}
                {held && <BankHeld held={held} items={items} />}
              </span>
            )}
          </span>
        </span>
      </th>
      {cols.map((c) => <DrawCell key={c.s.day} items={items} col={c} dispatch={dispatch} />)}
      <td className="tot-draw">{total || ''}</td>
    </tr>
  );
}

function DrawCell({ items, col, dispatch }: { items: ItemProto[]; col: ArmsCol; dispatch: (a: Action) => void }) {
  const { t } = useI18n();
  const { s, reserve, carried, citizens } = col;
  const sum = (m: Record<string, number>) => items.reduce((n, it) => n + (m[it.id] ?? 0), 0);
  const draw = sum(s.draw), city = sum(s.bank), dealt = sum(carried), spare = sum(reserve), over = sum(s.over) + sum(s.short);
  /** Adds `delta` to the drawn count of each item. */
  const apply = (delta: Record<string, number>) => {
    for (const [id, n] of Object.entries(delta)) if (n) dispatch(onDay(s.day, { type: 'draw', itemId: id, count: (s.draw[id] ?? 0) + n }));
  };
  // room on that day's watch for one more copy of `it` on top of `draw`: one bag of each kind per watcher, slots in
  // the watchers' bags (a bag drawn adds its own), one heavy item per watcher
  const fits = (draw: Record<string, number>, it: ItemProto): 'roomBags' | 'roomFull' | 'roomHeavy' | null => {
    const r = drawRoom(s.watch, citizens, { ...draw, [it.id]: (draw[it.id] ?? 0) + 1 });
    return r.bagsOver > 0 ? 'roomBags' : r.heavy > r.heavyMax ? 'roomHeavy' : r.used > r.slots ? 'roomFull' : null;
  };
  // one more: the item the town can spare most of, if the watchers have room for it; one less: the one drawn but least
  // handed out. `n` times (Shift: 10), one copy at a time, as many single clicks would; stops when nothing is left to
  // draw or to put back, or when the watchers' bags are full. Blocked (nothing drawn at all, or the bags filled up on
  // the way), a popup at `at` says why.
  const more = (n: number, at: Parameters<typeof showBlocked>[1]) => {
    const left = { ...reserve };
    const drawn = { ...s.draw };
    const delta: Record<string, number> = {};
    let why: Key | null = null;
    for (let i = 0; i < n; i++) {
      const spareNow = items.filter((x) => (left[x.id] ?? 0) > 0);
      const it = spareNow.filter((x) => !fits(drawn, x)).sort((a, b) => (left[b.id] ?? 0) - (left[a.id] ?? 0))[0];
      if (!it) {
        why = spareNow.length ? fits(drawn, spareNow[0]) : i === 0 ? (city > 0 ? 'refuse_noSpare' : 'refuse_none') : null;
        break;
      }
      left[it.id] -= 1;
      drawn[it.id] = (drawn[it.id] ?? 0) + 1;
      delta[it.id] = (delta[it.id] ?? 0) + 1;
    }
    apply(delta);
    if (why) showBlocked(t(why), at);
  };
  // why one more cannot be drawn although the town can spare one (shown in the tooltip, the cell greyed)
  const spareIts = items.filter((x) => (reserve[x.id] ?? 0) > 0);
  const blocked = spareIts.length > 0 && spareIts.every((x) => fits(s.draw, x)) ? fits(s.draw, spareIts[0]) : null;
  const less = (n: number) => {
    const drawn: Record<string, number> = Object.fromEntries(items.map((x) => [x.id, s.draw[x.id] ?? 0]));
    const free = (id: string) => drawn[id] - (carried[id] ?? 0);
    const delta: Record<string, number> = {};
    for (let i = 0; i < n; i++) {
      const it = items.filter((x) => drawn[x.id] > 0).sort((a, b) => free(b.id) - free(a.id) || drawn[b.id] - drawn[a.id])[0];
      if (!it) break;
      drawn[it.id] -= 1;
      delta[it.id] = (delta[it.id] ?? 0) - 1;
    }
    apply(delta);
  };
  const step = (e: { shiftKey: boolean }) => (e.shiftKey ? 10 : 1);
  const tip = [t('drawTip', { draw, city, dealt, spare }), over ? t('drawOver', { n: over }) : null, blocked ? t(blocked) : null, t('drawHint')].filter(Boolean).join(' · ');
  // touch: a long press (the right click of touch.ts) opens a stepper under the cell instead of taking one away
  const touch = useRef(false);
  const [stepper, setStepper] = useState<{ x: number; y: number } | null>(null);
  return (
    <td
      className={`st draw ${over ? 'short' : draw === 0 ? 'zero' : ''} ${spare > 0 && !blocked ? 'can' : ''} ${col.pick ? `pick-${col.pick}` : ''} ${col.past ? 'past' : ''}`}
      data-day={s.day} title={col.pick ? (col.undealt ? t('dealDay', { n: col.undealt, d: s.day }) : t('dealNone')) : tip}
      tabIndex={0} role="button" aria-label={tip}
      onClick={(e) => more(step(e), e)}
      onPointerDown={(e) => { touch.current = e.pointerType === 'touch'; }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (!touch.current) return less(step(e));
        const r = e.currentTarget.getBoundingClientRect();
        setStepper({ x: r.left + r.width / 2, y: r.bottom });
      }}
      onKeyDown={(e) => {
        // Shift only with Enter/Space/Delete/Backspace: on some layouts + and - need Shift themselves
        if (e.key === '+') { e.preventDefault(); more(1, e.currentTarget); }
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); more(step(e), e.currentTarget); }
        if (e.key === '-') { e.preventDefault(); less(1); }
        if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); less(step(e)); }
      }}
    >
      {draw > 0 ? <b>{draw}</b> : <span className="none">·</span>}<small>/{city}</small>
      {draw > 0 && dealt < draw && <i className="undealt" title={t('drawUndealt', { n: draw - dealt })}>{draw - dealt}</i>}
      {stepper && (
        <DrawStepper x={stepper.x} y={stepper.y} day={s.day} draw={draw} city={city} canLess={draw > 0} canMore={spare > 0 && !blocked}
          more={more} less={less} onClose={() => setStepper(null)} />
      )}
    </td>
  );
}

/** −10 / −1 / count / +1 / +10 under a weapon cell (touch screens); stays open for repeated taps. */
function DrawStepper({ x, y, day, draw, city, canLess, canMore, more, less, onClose }: {
  x: number; y: number; day: number; draw: number; city: number; canLess: boolean; canMore: boolean;
  more: (n: number, at: Element) => void; less: (n: number) => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node)) return;
      // a tap outside only closes it: the click it makes (one more on a cell, say) is dropped
      const swallow = (c: MouseEvent) => { c.preventDefault(); c.stopPropagation(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 600);
      onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    window.addEventListener('resize', onClose);
    window.addEventListener('scroll', onClose, true);
    return () => {
      window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key);
      window.removeEventListener('resize', onClose); window.removeEventListener('scroll', onClose, true);
    };
  }, [onClose]);
  const left = Math.max(4, Math.min(x - 110, window.innerWidth - 224));
  return (
    // the cell's own click (one more) and keys must not see what happens in here
    <div ref={ref} className="dstep" role="group" aria-label={`${t('day')} ${day}`} style={{ left, top: y + 4 }}
      onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      <button type="button" disabled={!canLess} onClick={() => less(10)}>−10</button>
      <button type="button" disabled={!canLess} onClick={() => less(1)}>−</button>
      <span className="n"><b>{draw}</b><small>/{city}</small></span>
      <button type="button" disabled={!canMore} onClick={(e) => more(1, e.currentTarget)}>+</button>
      <button type="button" disabled={!canMore} onClick={(e) => more(10, e.currentTarget)}>+10</button>
    </div>
  );
}

function CellIcon({ className, payload, children }: { className: string; payload: Payload; children: ReactNode }) {
  const { dispatch } = useDnd();
  const drag = useDrag(payload);
  // right click: take it away (a status, or one item back to the bank) on that day
  const remove = (): Action | null => {
    if (payload.kind === 'citizen' || payload.kind === 'build' || payload.day === undefined) return null;
    if (payload.kind === 'status') return payload.from === 'palette' ? null : onDay(payload.day, { type: 'removeStatus', citizenId: payload.from.citizenId, status: payload.status });
    return payload.from.kind === 'watcher' ? onDay(payload.day, { type: 'moveItem', itemId: payload.itemId, from: payload.from, to: { kind: 'bank' } }) : null;
  };
  // don't let the cell take the press as a watch toggle
  return (
    <span
      className={`${className} ${drag.active ? 'is-dragged' : ''}`} {...drag.props}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); const a = remove(); if (a) dispatch(a); }}
    >
      {children}
    </span>
  );
}

/** What each building does for the watch (tooltip of the picker). */
export const BUILD_HELP: Record<BuildStep['field'], Key> = {
  roundPath: 'b_round_path', adjust: 'b_shield', armory: 'b_armor', ikea: 'b_ikea', petShop: 'b_animfence', gutters: 'b_sewers',
  grinder: 'b_grinder2', guardroom: 'b_guardroom', sprinkler: 'b_sprinkler', gasGun: 'b_gazspray', trebuchet: 'b_catapult3', valve: 'b_valve',
  pool: 'b_pool',
};

/** Tonight's town with this building / level built (true) or taken away (false: a level goes back one). */
export function townBuild(s: BuildStep, on: boolean): Action {
  return { type: 'town', patch: { [s.field]: s.level === undefined ? on : on ? s.level : s.level - 1 } };
}

/** Name of a building step: "Chemin de ronde niv. 2". */
export function useStepName() {
  const { t, L } = useI18n();
  return (s: BuildStep) => `${L(BUILDINGS.get(s.building)!.label)}${s.level === undefined ? '' : ` · ${t('levelShort')} ${s.level}`}`;
}

/**
 * Top row of the plan: tonight's buildings, then the buildings (and levels) that will be there from each later day
 * on. Click a cell to choose them; drag an icon to another day to move it, right click to remove it.
 */
function BuildRow({ plan, days, dispatch }: { plan: Plan; days: number[]; dispatch: (a: Action) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<{ day: number; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', key);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); };
  }, [open]);
  return (
    <tr className="builds">
      <th scope="row" className="who" title={t('buildsHint')}>
        <img className="icon" src={img.building('small_round_path_#00')} alt="" /> <span className="nm">{t('buildsTitle')}</span>
      </th>
      {days.map((d) => (
        <BuildCell key={d} plan={plan} day={d} dispatch={dispatch}
          onOpen={(x, y) => setOpen(open?.day === d ? null : { day: d, x, y })} isOpen={open?.day === d} />
      ))}
      <th />
      {open && <BuildPicker plan={plan} day={open.day} x={open.x} y={open.y} dispatch={dispatch} onClose={() => setOpen(null)} />}
    </tr>
  );
}

function BuildCell({ plan, day, dispatch, onOpen, isOpen }: {
  plan: Plan; day: number; dispatch: (a: Action) => void; onOpen: (x: number, y: number) => void; isOpen: boolean;
}) {
  const { t } = useI18n();
  const name = useStepName();
  const today = day <= plan.town.day;
  const drop = useDrop(`build:${day}`, (p): Resolution => {
    if (p.kind !== 'build' || p.day === day) return null;
    const s = BUILD_STEP.get(p.key)!;
    // onto tonight: built tonight, no longer planned
    return today ? { type: 'batch', actions: [townBuild(s, true), { type: 'build', key: p.key, day: null }] } : { type: 'build', key: p.key, day };
  });
  // tonight: what is built (highest level only); later days: what gets finished that day (and is not there tonight)
  const here = today
    ? BUILD_STEPS.filter((s) => isBuilt(plan.town, s) && (s.level === undefined || plan.town[s.field] === s.level))
    : BUILD_STEPS.filter((s) => plan.builds?.[s.key] === day && !isBuilt(plan.town, s));
  return (
    <td
      className={`bcell ${today ? 'today' : ''} ${day < currentDay(plan) ? 'past' : ''} ${isOpen ? 'open' : ''} ${drop.isOver ? 'drop-over' : drop.canDrop ? 'drop-ok' : ''}`}
      {...drop.props}
      title={here.length ? here.map(name).join(', ') : t(today ? 'buildsNone' : 'buildsAdd')}
      onClick={(e) => { if (drop.props.onClick) return drop.props.onClick(e); const r = e.currentTarget.getBoundingClientRect(); onOpen(r.left, r.bottom); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); onOpen(r.left, r.bottom); } }}
      tabIndex={0}
      role="button"
      aria-haspopup="dialog"
      aria-label={`${t('buildsTitle')} · ${t('day')} ${day}${here.length ? ` : ${here.map(name).join(', ')}` : ''}`}
    >
      {here.length === 0 ? <span className="add" aria-hidden>＋</span> : here.map((s) => <BuildIcon key={s.key} step={s} day={day} today={today} dispatch={dispatch} />)}
    </td>
  );
}

function BuildIcon({ step, day, today, dispatch }: { step: BuildStep; day: number; today: boolean; dispatch: (a: Action) => void }) {
  const { t } = useI18n();
  const name = useStepName();
  // tonight's buildings are not dragged away (they are there); later ones move to another day
  const drag = useDrag({ kind: 'build', key: step.key, day }, !today);
  return (
    <span className={`bicon ${drag.active ? 'is-dragged' : ''}`} title={`${name(step)} · ${t('rightClickRemove')}`} {...drag.props}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); dispatch(today ? townBuild(step, false) : { type: 'build', key: step.key, day: null }); }}>
      <img src={img.building(step.building)} alt={name(step)} />
      {step.level !== undefined && <small>{step.level}</small>}
    </span>
  );
}

/** The buildings not there tonight: tick the ones finished for that day's watch. */
function BuildPicker({ plan, day, x, y, dispatch, onClose }: {
  plan: Plan; day: number; x: number; y: number; dispatch: (a: Action) => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const name = useStepName();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as Element).closest?.('td.bcell')) onClose();
    };
    window.addEventListener('pointerdown', down);
    return () => window.removeEventListener('pointerdown', down);
  }, [onClose]);
  const today = day <= plan.town.day;
  // tonight: every building, ticked when built; later days: what tonight's town does not have yet
  const steps = today ? BUILD_STEPS : BUILD_STEPS.filter((s) => !isBuilt(plan.town, s));
  const left = Math.max(4, Math.min(x, window.innerWidth - 300));
  return (
    <td className="bpick-host">
      <div ref={ref} className="bpick" role="dialog" aria-label={`${t('buildsTitle')} · ${t('day')} ${day}`} style={{ left, top: y + 2 }}>
        <div className="h">{today ? t('buildsPickToday') : t('buildsPick', { n: day })}</div>
        {steps.length === 0 && <div className="muted">{t('buildsAll')}</div>}
        {steps.map((s) => {
          const at = plan.builds?.[s.key];
          const on = today ? isBuilt(plan.town, s) : at === day;
          return (
            <label key={s.key} className={on ? 'on' : ''} title={t(BUILD_HELP[s.field])}>
              <input type="checkbox" checked={on}
                onChange={(e) => dispatch(today ? townBuild(s, e.target.checked) : { type: 'build', key: s.key, day: e.target.checked ? day : null })} />
              <img className="icon" src={img.building(s.building)} alt="" />
              <span className="nm">{name(s)}</span>
              {!today && at !== undefined && at !== day && <span className="at">{t('day')} {at}</span>}
            </label>
          );
        })}
      </div>
    </td>
  );
}

/** Which days the watch plan shows (Town tab). */
export function SeasonRange({ plan, dispatch }: { plan: Plan; dispatch: (a: Action) => void }) {
  const { t } = useI18n();
  const today = plan.town.day;
  const days = seasonDays(plan);
  const from = days[0], to = days[days.length - 1];
  const setRange = (f: number, tt: number) => {
    const nf = Math.max(today, Math.floor(f) || today);
    dispatch({ type: 'seasonRange', from: nf, to: Math.min(nf + SEASON_MAX_DAYS - 1, Math.max(nf, Math.floor(tt) || nf)) });
  };
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
        <label className="field">{t('seasonFrom')}
          <input type="number" min={today} value={from} style={{ width: 90 }} onChange={(e) => setRange(Number(e.target.value), to)} />
        </label>
        <label className="field">{t('seasonTo')}
          <input type="number" min={from} max={from + SEASON_MAX_DAYS - 1} value={to} style={{ width: 90 }} onChange={(e) => setRange(from, Number(e.target.value))} />
        </label>
        {[7, 14, 30].map((n) => (
          <button key={n} type="button" className="gw-btn small" onClick={() => setRange(from, from + n - 1)}>{t('seasonNDays', { n })}</button>
        ))}
      </div>
      <p className="muted" style={{ marginBottom: 0 }}>{t('seasonRangeHint', { max: SEASON_MAX_DAYS })}</p>
    </>
  );
}

/** A plan over the shown days: the watch defense it provides (summed), the chance that at least one watcher dies, and the average number of deaths. */
function planFigures(p: Plan, days: number[]) {
  let def = 0, deaths = 0, allSurvive = 1;
  for (const d of days) {
    const tot = computeWatch(planForDay(p, d));
    def += tot.total;
    deaths += tot.expectedDeaths;
    allSurvive *= 1 - tot.anyDeath;
  }
  return { def, deaths, anyDeath: 1 - allSurvive };
}

/**
 * The plans de veille of the town: switch, copy, start empty, rename, delete. Each tab shows its figures over the
 * shown days, to compare plans against the same setting.
 */
function PlanBar({ file, days, dispatch }: { file: TownFile; days: number[]; dispatch: (a: Action) => void }) {
  const { t, lang } = useI18n();
  const [renaming, setRenaming] = useState<string | null>(null);
  const figures = useMemo(() => file.plans.map((_, i) => planFigures(composePlan(file, i), days)), [file, days]);
  const nextName = () => {
    const used = new Set(file.plans.map((p) => p.name));
    for (let i = file.plans.length + 1; ; i++) { const n = t('planName', { n: i }); if (!used.has(n)) return n; }
  };
  return (
    <div className="scenbar planbar" role="tablist" aria-label={t('plans')}>
      <span className="lbl" title={t('plansHint')}>{t('plans')}</span>
      {file.plans.map((p, i) => {
        const on = i === file.active;
        const f = figures[i];
        return (
          <span key={i} className={`scen ${on ? 'on' : ''}`}>
            {on && renaming !== null ? (
              <input
                className="input" autoFocus value={renaming} aria-label={t('planRename')}
                onChange={(e) => setRenaming(e.target.value)}
                onBlur={() => { dispatch({ type: 'planRename', index: i, name: renaming }); setRenaming(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }}
              />
            ) : (
              <button type="button" role="tab" aria-selected={on} className="nm" title={on ? t('planRename') : t('planOpen')}
                onClick={() => (on ? setRenaming(p.name) : dispatch({ type: 'planSwitch', index: i }))}>
                {p.name}
              </button>
            )}
            <span className="st" title={t('planFigures')}>
              {f.def.toLocaleString(lang)}<Icon name="small_def" alt={t('defense')} /> · {fmtChance(lang, f.anyDeath)} ({fmtDeaths(lang, f.deaths)})<Icon name="death" alt={t('death')} />
            </span>
            {file.plans.length > 1 && (
              <button type="button" className="gw-x" aria-label={`${t('planDelete')} : ${p.name}`} title={t('planDelete')}
                onClick={() => { if (confirm(t('planDeleteConfirm', { name: p.name }))) dispatch({ type: 'planDelete', index: i }); }}>✕</button>
            )}
          </span>
        );
      })}
      <button type="button" className="gw-btn small" title={t('planCopyTitle')} onClick={() => dispatch({ type: 'planNew', copy: true, name: nextName() })}>{t('planCopy')}</button>
      <button type="button" className="gw-btn small" title={t('planEmptyTitle')} onClick={() => dispatch({ type: 'planNew', copy: false, name: nextName() })}>{t('planEmpty')}</button>
    </div>
  );
}
