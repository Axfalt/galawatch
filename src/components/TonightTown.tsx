import { useState } from 'react';
import { img } from '../data/game';
import { useI18n } from '../i18n';
import { BUILD_STEPS, isBuilt } from '../engine/rules';
import type { Plan, TownType } from '../engine/types';
import type { Action } from '../state';
import { readFold, writeFold } from '../settings';
import { BUILD_HELP, townBuild, useStepName } from './SeasonView';
import { Icon } from './common';

/**
 * Simple mode: tonight's town in one block (what the advanced mode spreads over the Ville tab and the watch plan):
 * day, town type, attack, town defense, dump, and the buildings that change the watch.
 */
export function TonightTown({ plan, dispatch, synced }: {
  plan: Plan; dispatch: (a: Action) => void;
  /** synced from MyHordes: the game gives the day */
  synced: boolean;
}) {
  const { t } = useI18n();
  const name = useStepName();
  const [open, setOpen] = useState(() => readFold('simpleTown', true));
  const toggle = () => { writeFold('simpleTown', !open); setOpen(!open); };
  const { town } = plan;
  const day = town.day;
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const set = (patch: { attackMax?: number | null; townDef?: number | null; dump?: number | null }) => dispatch({ type: 'dayTown', day, patch });
  const built = BUILD_STEPS.filter((s) => isBuilt(town, s) && (s.level === undefined || town[s.field] === s.level));
  return (
    <section className="gw-cell tonight-town" aria-labelledby="tt-h">
      <h2 id="tt-h" className="gw-h">
        <button type="button" className="fold-h" aria-expanded={open} onClick={toggle}>
          <span aria-hidden className="caret">{open ? '▾' : '▸'}</span><Icon name="small_def" />{t('tonightTown')}
        </button>
        {!open && (
          <span className="hint tt-short">
            {t('day')} {day} · <Icon name="small_zombie" alt={t('sumAttack')} />{town.attackMax} · <Icon name="small_def" alt={t('sumTownDef')} />{town.townDef}
            {built.map((s) => <img key={s.key} className="icon" src={img.building(s.building)} alt={name(s)} title={name(s)} />)}
          </span>
        )}
      </h2>
      {open && (
        <>
          <div className="tt-fields">
            <label className="field">{t('day')}
              {synced
                ? <span className="tt-fixed" title={t('tonightSynced')}>{day}</span>
                : <input type="number" min={1} value={day} onChange={(e) => e.target.value !== '' && dispatch({ type: 'town', patch: { day: Math.max(1, Math.floor(Number(e.target.value)) || 1) } })} />}
            </label>
            <label className="field">{t('townType')}
              <select value={town.type} onChange={(e) => dispatch({ type: 'town', patch: { type: e.target.value as TownType } })}>
                {(['normal', 'small', 'panda'] as TownType[]).map((ty) => <option key={ty} value={ty}>{t(`type_${ty}`)}</option>)}
              </select>
            </label>
            <label className="field"><span><Icon name="small_zombie" />{t('sumAttack')}</span>
              <input type="number" min={0} value={town.attackMax} onChange={(e) => set({ attackMax: num(e.target.value) })} />
            </label>
            <label className="field"><span><Icon name="small_def" />{t('sumTownDef')}</span>
              <input type="number" min={0} value={town.townDef} onChange={(e) => set({ townDef: num(e.target.value) })} />
            </label>
            <label className="field" title={t('dumpHint')}><span><Icon name="small_def" />{t('dump')}</span>
              <input type="number" min={0} value={town.dump || ''} placeholder="0" onChange={(e) => set({ dump: num(e.target.value) })} />
            </label>
          </div>
          <fieldset className="tt-builds">
            <legend>{t('buildsPickToday')}</legend>
            {BUILD_STEPS.map((s) => {
              const on = isBuilt(town, s);
              return (
                <label key={s.key} className={on ? 'on' : ''} title={t(BUILD_HELP[s.field])}>
                  <input type="checkbox" checked={on} onChange={(e) => dispatch(townBuild(s, e.target.checked))} />
                  <img className="icon" src={img.building(s.building)} alt="" />
                  <span className="nm">{name(s)}</span>
                </label>
              );
            })}
          </fieldset>
        </>
      )}
    </section>
  );
}
