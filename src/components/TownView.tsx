import { img } from '../data/game';
import { fmtPct, useI18n, type Key } from '../i18n';
import { ATTACK_MEAN, ATTACK_MEDIAN, DEFAULT_UNKNOWN_ATTACK, attackRange, unknownAttack, BASE_DEATH, computeWatcher, defenseScale, fullTownDef, watcherCap } from '../engine/rules';
import type { Plan, Town, TownType, UnknownAttack } from '../engine/types';
import type { Action } from '../state';
import { Icon, riskColor } from './common';
import { SeasonRange } from './SeasonView';


export function TownView({ plan, dispatch, onReset, onDemo }: { plan: Plan; dispatch: (a: Action) => void; onReset: () => void; onDemo: () => void }) {
  const { t, lang } = useI18n();
  const { town } = plan;
  const set = (patch: Partial<Town>) => dispatch({ type: 'town', patch });
  const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  const fresh = computeWatcher({ id: '', name: '', profession: 'basic', pastWatches: 0, baths: 0, statuses: [], strategy: -1, proLegacy: false, ghoul: false, away: false, slots: 4 }, {}, town).death;
  const scale = defenseScale(town);

  return (
    <div className="layout">
      <div className="main">
        <section className="gw-cell" aria-labelledby="town-h">
          <h2 id="town-h" className="gw-h">{t('tabTown')}
            <span className="hint" style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="gw-btn small" onClick={onDemo}>{t('loadDemo')}</button>
              <button type="button" className="gw-btn small danger" onClick={onReset}>{t('resetTown')}</button>
            </span>
          </h2>
          <div className="grid2">
            <label className="field">{t('townName')}<input value={town.name} onChange={(e) => set({ name: e.target.value })} maxLength={60} /></label>
            <label className="field">{t('day')}<input type="number" min={1} value={town.day} onChange={(e) => set({ day: Math.max(1, num(e.target.value)) })} /></label>
          </div>
          <fieldset style={{ border: 0, padding: 0, margin: '12px 0 0' }}>
            <legend className="field" style={{ marginBottom: 4 }}>{t('townType')}</legend>
            <div className="grid2">
              {(['normal', 'small', 'panda'] as TownType[]).map((ty) => (
                <label key={ty} className="check" style={{ padding: '8px 10px', background: town.type === ty ? '#a5381b' : 'var(--strip)', border: `1px solid ${town.type === ty ? 'var(--strip-text)' : 'var(--line)'}`, alignItems: 'flex-start' }}>
                  <input type="radio" name="townType" checked={town.type === ty} onChange={() => set({ type: ty })} />
                  <span><b>{t(`type_${ty}`)}</b><br /><span className="muted">{t(`type_${ty}_note` as Key)}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
        </section>

        <section className="gw-cell" aria-labelledby="atk-h">
          <h2 id="atk-h" className="gw-h"><img className="icon" src={img.building('small_round_path_#00')} alt="" />{t('attackTitle')}</h2>
          <div className="grid2">
            <label className="field">{t('attackMin')}<input type="number" min={0} value={town.attackMin} onChange={(e) => set({ attackMin: num(e.target.value) })} /></label>
            <label className="field">{t('attackMax')}<input type="number" min={0} value={town.attackMax} onChange={(e) => set({ attackMax: num(e.target.value) })} /></label>
            <label className="field">{t('townDefLabel')}<input type="number" min={0} value={town.townDef} onChange={(e) => set({ townDef: num(e.target.value) })} /></label>
            <label className="field" title={t('dumpHint')}>{t('dumpTonight')}<input type="number" min={0} value={town.dump ?? 0} onChange={(e) => set({ dump: num(e.target.value) })} /></label>
          </div>
          <p className="muted" style={{ marginBottom: 0 }}>{t('attackHint')}</p>
        </section>

        <UnknownAttackBlock town={town} set={set} />

        <section className="gw-cell" aria-labelledby="range-h">
          <h2 id="range-h" className="gw-h">{t('seasonRangeTitle')}</h2>
          <SeasonRange plan={plan} dispatch={dispatch} />
        </section>
      </div>

      <aside className="side gw-cell" aria-labelledby="fx-h">
        <h2 id="fx-h" className="gw-h">{t('effects')}</h2>
        <div className="tiles" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <div className="tile"><div className="lbl">{t('capLabel')}</div><div className="val"><Icon name="small_human" />{watcherCap(town)}</div></div>
          <div className="tile"><div className="lbl">{t('scaleLabel')}</div><div className="val"><Icon name="small_def" />×{String(scale).replace('.', lang === 'fr' ? ',' : '.')}</div></div>
          <div className="tile"><div className="lbl">{t('sumNeed')}</div><div className="val" style={{ color: 'var(--warn)' }}><Icon name="small_zombie" />{Math.max(0, town.attackMax - fullTownDef(town))}</div></div>
          <div className="tile"><div className="lbl">{t('freshDeath')}</div><div className="val" style={{ color: riskColor(fresh) }}><Icon name="death" />{fmtPct(lang, fresh)}</div></div>
        </div>
        {town.roundPath < 0 && <div className="warn"><Icon name="small_warning" />{t('watchClosed')}</div>}
        {!town.armory && <div className="warn"><Icon name="small_warning" />{t('warn_noArmory')}</div>}
        <p className="muted">{t('line_base')} : {fmtPct(lang, BASE_DEATH)}</p>
      </aside>
    </div>
  );
}

/**
 * How the plan takes the attack of a later day nobody typed: the game's maximum (safest), or its mean / median with a
 * margin of ± X % each. Example shown on tomorrow.
 */
function UnknownAttackBlock({ town, set }: { town: Town; set: (patch: Partial<Town>) => void }) {
  const { t, lang } = useI18n();
  const u = { ...DEFAULT_UNKNOWN_ATTACK, ...town.unknownAttack };
  const put = (patch: Partial<UnknownAttack>) => set({ unknownAttack: { ...u, ...patch } });
  const day = town.day + 1;
  const r = attackRange(day);
  const used = unknownAttack(town, day);
  const pct = (x: number) => `${Math.round(x * 1000) / 10}`.replace('.', lang === 'fr' ? ',' : '.');
  const opts: { mode: UnknownAttack['mode']; label: string; note: string; margin?: 'meanMargin' | 'medianMargin' }[] = [
    { mode: 'max', label: t('ua_max'), note: t('ua_max_note') },
    { mode: 'mean', label: t('ua_mean'), note: t('ua_mean_note', { p: pct(ATTACK_MEAN) }), margin: 'meanMargin' },
    { mode: 'median', label: t('ua_median'), note: t('ua_median_note', { p: pct(ATTACK_MEDIAN) }), margin: 'medianMargin' },
  ];
  return (
    <section className="gw-cell" aria-labelledby="ua-h">
      <h2 id="ua-h" className="gw-h"><img className="icon" src={img.icon('small_zombie')} alt="" />{t('uaTitle')}</h2>
      <p className="muted" style={{ marginTop: 0 }}>{t('uaHint')}</p>
      <div className="ua-list" role="radiogroup" aria-labelledby="ua-h">
        {opts.map((o) => (
          <label key={o.mode} className={`ua ${u.mode === o.mode ? 'on' : ''}`}>
            <input type="radio" name="unknownAttack" checked={u.mode === o.mode} onChange={() => put({ mode: o.mode })} />
            <span className="txt"><b>{o.label}</b><span className="muted">{o.note}</span></span>
            {o.margin && (
              <span className="margin">±
                <input type="number" min={0} max={100} step={1} value={u[o.margin]} aria-label={`${o.label} : ±%`}
                  onChange={(e) => put({ [o.margin!]: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) })} />%
              </span>
            )}
          </label>
        ))}
      </div>
      <p className="ua-example">{t('uaExample', { d: day, min: r.min, max: r.max, umin: used.min, umax: used.max })}</p>
    </section>
  );
}
