import { BUILDINGS, img } from '../data/game';
import { fmtPct, useI18n, type Key } from '../i18n';
import { BASE_DEATH, computeWatcher, defenseScale, fullTownDef, watcherCap } from '../engine/rules';
import type { Plan, Town, TownType } from '../engine/types';
import type { Action } from '../state';
import { Icon, riskColor } from './common';
import { SeasonRange } from './SeasonView';

const TOGGLES: { key: keyof Town; building: string; help: Key }[] = [
  { key: 'armory', building: 'small_armor_#00', help: 'b_armor' },
  { key: 'ikea', building: 'small_ikea_#00', help: 'b_ikea' },
  { key: 'petShop', building: 'small_animfence_#00', help: 'b_animfence' },
  { key: 'gutters', building: 'small_sewers_#00', help: 'b_sewers' },
  { key: 'grinder', building: 'small_grinder2_#00', help: 'b_grinder2' },
  { key: 'guardroom', building: 'small_watchmen_#02', help: 'b_guardroom' },
  { key: 'sprinkler', building: 'small_sprinkler_#00', help: 'b_sprinkler' },
  { key: 'gasGun', building: 'small_gazspray_#00', help: 'b_gazspray' },
  { key: 'trebuchet', building: 'small_catapult3_#00', help: 'b_catapult3' },
];

export function TownView({ plan, dispatch, onReset, onDemo }: { plan: Plan; dispatch: (a: Action) => void; onReset: () => void; onDemo: () => void }) {
  const { t, L, lang } = useI18n();
  const { town } = plan;
  const set = (patch: Partial<Town>) => dispatch({ type: 'town', patch });
  const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  const fresh = computeWatcher({ id: '', name: '', profession: 'basic', pastWatches: 0, baths: 0, statuses: [], strategy: -1, proLegacy: false, ghoul: false, away: false, slots: 4 }, {}, town).death;
  const scale = defenseScale(town);
  const bName = (id: string) => L(BUILDINGS.get(id)!.label);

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

        <section className="gw-cell" aria-labelledby="range-h">
          <h2 id="range-h" className="gw-h">{t('seasonRangeTitle')}</h2>
          <SeasonRange plan={plan} dispatch={dispatch} />
        </section>

        <section className="gw-cell" aria-labelledby="bld-h">
          <h2 id="bld-h" className="gw-h">{t('buildingsTitle')}</h2>
          <div className={`brow ${town.roundPath < 0 ? 'off' : ''}`}>
            <img className="icon" src={img.building('small_round_path_#00')} alt="" />
            <div className="txt"><b>{bName('small_round_path_#00')}</b><span className="muted">{t('b_round_path')}</span></div>
            <label className="field" style={{ flexDirection: 'row', alignItems: 'center' }}>{t('level')}
              <select value={town.roundPath} onChange={(e) => set({ roundPath: Number(e.target.value) })}>
                <option value={-1}>{t('notBuilt')}</option>{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>
          <div className={`brow ${town.adjust < 0 ? 'off' : ''}`}>
            <img className="icon" src={img.building('item_shield_#00')} alt="" />
            <div className="txt"><b>{bName('item_shield_#00')}</b><span className="muted">{t('b_shield')}</span></div>
            <label className="field" style={{ flexDirection: 'row', alignItems: 'center' }}>{t('level')}
              <select value={town.adjust} onChange={(e) => set({ adjust: Number(e.target.value) })}>
                <option value={-1}>{t('notBuilt')}</option>
                {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n} · ×{(1.1 + n / 100).toFixed(2).replace('.', lang === 'fr' ? ',' : '.')}</option>)}
              </select>
            </label>
          </div>
          {TOGGLES.map((b) => (
            <label key={b.key} className={`brow ${town[b.key] ? '' : 'off'}`} style={{ cursor: 'pointer' }}>
              <img className="icon" src={img.building(b.building)} alt="" />
              <div className="txt"><b>{bName(b.building)}</b><span className="muted">{t(b.help)}</span></div>
              <input type="checkbox" role="switch" checked={!!town[b.key]} onChange={(e) => set({ [b.key]: e.target.checked } as Partial<Town>)} style={{ width: 20, height: 20, accentColor: '#a5381b' }} />
            </label>
          ))}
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
