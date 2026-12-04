import { useState } from 'react';
import { GAME, STATUSES, img } from '../data/game';
import { useI18n } from '../i18n';
import { addStatus } from '../engine/rules';
import type { Citizen, Plan } from '../engine/types';
import type { Action } from '../state';
import { Modal, StatusChip } from './common';

const newCitizen = (): Citizen => ({
  id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: '', profession: 'basic', pastWatches: 0, baths: 0,
  statuses: [], strategy: -1, enduring: -1, proLegacy: false, ghoul: false, away: false, slots: 4,
});

export function CitizenEditor({ plan, citizenId, dispatch, onClose }: { plan: Plan; citizenId: string | null; dispatch: (a: Action) => void; onClose: () => void }) {
  const { t, L } = useI18n();
  const existing = citizenId ? plan.citizens.find((c) => c.id === citizenId) : undefined;
  const [c, setC] = useState<Citizen>(existing ?? newCitizen());
  const set = (patch: Partial<Citizen>) => setC({ ...c, ...patch });
  const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  const save = () => {
    dispatch({ type: 'upsertCitizen', citizen: { ...c, name: c.name.trim() || '?' } });
    onClose();
  };
  const statusOptions = GAME.statuses.filter((s) => !c.statuses.includes(s.id) && addStatus(c.statuses, s.id));
  return (
    <Modal title={<><img className="icon" src={img.profession(c.profession)} alt="" />{t('citizenTitle')}{c.name ? ` · ${c.name}` : ''}</>} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="grid2">
          <label className="field">{t('name')}<input value={c.name} onChange={(e) => set({ name: e.target.value })} autoFocus required maxLength={40} /></label>
          <label className="field">{t('profession')}
            <select value={c.profession} onChange={(e) => set({ profession: e.target.value })}>
              {GAME.professions.map((p) => <option key={p.id} value={p.id}>{L(p.label)}</option>)}
            </select>
          </label>
          <label className="field">{t('pastWatches')}<input type="number" min={0} value={c.pastWatches} onChange={(e) => set({ pastWatches: num(e.target.value) })} /></label>
          <label className="field">{t('baths')}<input type="number" min={0} value={c.baths} onChange={(e) => set({ baths: num(e.target.value) })} /></label>
          <label className="field">{t('slots')}
            <select value={c.slots} onChange={(e) => set({ slots: Number(e.target.value) })}>
              {[4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <span className="muted" style={{ fontVariant: 'normal', fontWeight: 600 }}>{t('slotsHelp')}</span>
          </label>
        </div>
        <label className="field">{t('strategy')}
          <select value={c.strategy} onChange={(e) => set({ strategy: Number(e.target.value) })}>
            <option value={-1}>{t('strategyNone')}</option>
            {[0, 1, 2, 3].map((n) => <option key={n} value={n}>S{n + 1}</option>)}
          </select>
          <span className="muted" style={{ fontVariant: 'normal', fontWeight: 600 }}>{t('strategyHelp')}</span>
        </label>
        <label className="field">{t('enduring')}
          <select value={c.enduring} onChange={(e) => set({ enduring: Number(e.target.value) })}>
            <option value={-1}>{t('strategyNone')}</option>
            {[0, 1, 2, 3].map((n) => <option key={n} value={n}>E{n + 1}</option>)}
          </select>
          <span className="muted" style={{ fontVariant: 'normal', fontWeight: 600 }}>{t('enduringHelp')}</span>
        </label>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <label className="check"><input type="checkbox" checked={c.proLegacy} onChange={(e) => set({ proLegacy: e.target.checked })} />{t('proLegacy')}</label>
          <label className="check"><input type="checkbox" checked={c.ghoul} onChange={(e) => set({ ghoul: e.target.checked })} />{t('ghoul')}</label>
          <label className="check"><input type="checkbox" checked={c.away} onChange={(e) => set({ away: e.target.checked })} />{t('awayLabel')}</label>
        </div>
        <div className="field">{t('statusPalette')}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
            {c.statuses.map((s) => <StatusChip key={s} id={s} onRemove={() => set({ statuses: c.statuses.filter((x) => x !== s) })} />)}
            <select className="input" value="" aria-label={t('statusPalette')} onChange={(e) => { const n = addStatus(c.statuses, e.target.value); if (n) set({ statuses: n }); }}>
              <option value="">＋</option>
              {statusOptions.map((s) => <option key={s.id} value={s.id}>{L(STATUSES.get(s.id)!.label)}</option>)}
            </select>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          {existing && <button type="button" className="gw-btn danger" onClick={() => { dispatch({ type: 'deleteCitizen', id: c.id }); onClose(); }}>{t('delete')}</button>}
          <button type="button" className="gw-btn" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="gw-btn">{t('save')}</button>
        </div>
      </form>
    </Modal>
  );
}
