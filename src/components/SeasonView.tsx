import { useEffect, useRef, useState } from 'react';
import { img } from '../data/game';
import { fmtPct, useI18n, watchesLabel } from '../i18n';
import { SEASON_MAX_DAYS, planForDay, projectSeason, seasonDays } from '../engine/rules';
import type { Plan } from '../engine/types';
import type { Action } from '../state';
import { riskBg } from './common';

export function SeasonView({ plan, dispatch, onOpenDay }: { plan: Plan; dispatch: (a: Action) => void; onOpenDay: (day: number) => void }) {
  const { t, lang } = useI18n();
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
  return (
    <div className="layout">
      <section className="main gw-cell" aria-labelledby="season-h">
        <h2 id="season-h" className="gw-h">{t('seasonTitle')}</h2>
        <p className="muted" style={{ marginTop: 0 }}>{t('seasonHint')}</p>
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
                    {cells.map((cell) => {
                      return (
                        <td
                          key={cell.day}
                          className={`cell ${cell.watching ? 'on' : 'rest'}`}
                          style={{ background: riskBg(cell.death) }}
                          role="checkbox"
                          aria-checked={cell.watching}
                          tabIndex={0}
                          aria-label={`${c.name}, ${t('day')} ${cell.day}: ${fmtPct(lang, cell.death)}`}
                          title={watchesLabel(t, cell.pastWatches)}
                          onPointerDown={(e) => { e.preventDefault(); paint.current = { on: !cell.watching }; toggle(c.id, cell.day, !cell.watching); }}
                          onPointerEnter={() => { if (paint.current && cell.watching !== paint.current.on) toggle(c.id, cell.day, paint.current.on); }}
                          onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(c.id, cell.day, !cell.watching); } }}
                        >
                          {cell.watching ? fmtPct(lang, cell.death) : <>{t('rest')}<br />{fmtPct(lang, cell.death)}</>}
                        </td>
                      );
                    })}
                    <td style={{ textAlign: 'center', fontWeight: 900 }}>{planned}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted">{t('seasonNote')}</p>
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
