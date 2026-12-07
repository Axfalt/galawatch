import { BUILDINGS, ITEMS, RESOURCES, STATUSES, img } from '../data/game';
import { fmtPct, fmtSigned, useI18n, type Key } from '../i18n';
import { computeWatch, computeWatcher, defenseScale, itemOutcome, nextDayStatuses, type Line } from '../engine/rules';
import type { Plan } from '../engine/types';
import { Icon, Modal, StatusChip, WornInto, riskColor } from './common';

export function Breakdown({ plan, citizenId, onClose }: { plan: Plan; citizenId: string; onClose: () => void }) {
  const { t, L, lang } = useI18n();
  const c = plan.citizens.find((x) => x.id === citizenId);
  if (!c) return null;
  const w = plan.watch.find((x) => x.citizenId === citizenId);
  const items = w?.items ?? {};
  const calc = computeWatcher(c, items, plan.town);
  const totals = computeWatch(plan);
  const scale = defenseScale(plan.town);
  const p = (n: number) => fmtPct(lang, n);

  const label = (l: Line) => {
    const base = t(`line_${l.k}` as Key);
    if (l.k === 'status' && l.ref) return <><img className="icon" src={img.status(l.ref)} alt="" /> {L(STATUSES.get(l.ref)!.label)}</>;
    if ((l.k === 'item' || l.k === 'itemNoArmory' || l.k === 'itemSurvival') && l.ref) {
      const it = ITEMS.get(l.ref)!;
      return <><img className="icon" src={img.item(it)} alt="" /> {L(it.label)}{l.count && l.count > 1 ? ` ×${l.count}` : ''}{l.k === 'itemNoArmory' ? ` (${t('line_itemNoArmory')})` : ''}</>;
    }
    if (l.k === 'building' && l.ref) return <><img className="icon" src={img.building(l.ref)} alt="" /> {L(BUILDINGS.get(l.ref)!.label)}</>;
    if (l.k === 'fatigue' || l.k === 'fatiguePro') return <>{base} ({l.count === 1 ? t('pastWatches1') : t('pastWatchesN', { n: l.count ?? 0 })})</>;
    if (l.k === 'baths') return <><img className="icon" src={img.building('small_pool_#00')} alt="" /> {base}</>;
    return <>{base}</>;
  };

  const tomorrow = nextDayStatuses(c);
  const added = tomorrow.filter((s) => !c.statuses.includes(s));
  const lost = Object.entries(items)
    .map(([id, n]) => ({ it: ITEMS.get(id)!, n, fate: itemOutcome(ITEMS.get(id)!, plan.town) }))
    .filter((x) => x.fate !== 'kept' && x.fate !== 'inactive');

  return (
    <Modal title={<><img className="icon" src={img.profession(c.profession)} alt="" />{c.name} · {t('bdTitle')}</>} onClose={onClose}>
      <h3 style={{ margin: '0 0 4px', display: 'flex', gap: 6, alignItems: 'center' }}><Icon name="small_def" />{t('bdDefense')}</h3>
      <table className="calc"><tbody>
        {calc.defLines.map((l, i) => <tr key={i}><td>{label(l)}</td><td className="v">{fmtSigned(l.value)}</td></tr>)}
        <tr className="total"><td>{t('total')}</td><td className="v">{calc.def}</td></tr>
        {scale > 1 && <tr><td className="muted">{t('scaled')} (×{String(scale).replace('.', lang === 'fr' ? ',' : '.')}, {t('sumWatch').toLowerCase()} : {totals.total})</td><td className="v muted">≈ {Math.floor(calc.def * scale)}</td></tr>}
      </tbody></table>

      <h3 style={{ margin: '14px 0 4px', display: 'flex', gap: 6, alignItems: 'center' }}><Icon name="death" />{t('bdDeath')}</h3>
      <table className="calc"><tbody>
        {calc.deathLines.map((l, i) => <tr key={i}><td>{label(l)}</td><td className="v">{fmtSigned(l.value)}{lang === 'fr' ? ' ' : ''}%</td></tr>)}
        <tr className="total"><td>{t('total')}</td><td className="v" style={{ color: riskColor(calc.death) }}>{p(calc.death)}</td></tr>
      </tbody></table>

      <h3 style={{ margin: '14px 0 4px' }}>{t('bdWoundTerror')}</h3>
      <table className="calc"><tbody>
        <tr><td>{t('wound')} / {t('terror')} ({t('bdShown')})</td><td className="v">{p(calc.wound)} / {plan.town.trebuchet ? '—' : p(calc.terror)}</td></tr>
        <tr><td>{t('bdReal')}</td><td className="v">{p(calc.woundReal)} / {p(calc.terrorReal)}</td></tr>
      </tbody></table>

      <div className="box">
        <b>{t('bdTomorrow')}</b>
        {added.length === 0 && lost.length === 0 && <div>{t('bdTomorrowNone')}</div>}
        {added.length > 0 && <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>{added.map((s) => <StatusChip key={s} id={s} />)}</div>}
        {lost.length > 0 && (
          <div style={{ marginTop: 6 }}>
            <div className="muted">{t('itemsLost')}</div>
            {lost.map(({ it, n, fate }) => (
              <div key={it.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <img className="icon" src={img.item(it)} alt="" />{L(it.label)}{n > 1 ? ` ×${n}` : ''} <span className={`fate ${fate}`} title={fate === 'worn' && it.reload?.emptyLabel ? t('fate_wornInto', { item: L(it.reload.emptyLabel) }) : undefined}>{t(`fate_${fate}` as Key)}{fate === 'worn' && <WornInto it={it} />}</span>
                {fate === 'emptied' && it.reload?.uses && (
                  <span className="muted" style={{ display: 'inline-flex', gap: 3, alignItems: 'center' }}>
                    → {n} × <img className="icon" src={img.item(RESOURCES.get(it.reload.uses)!)} alt="" />{L(RESOURCES.get(it.reload.uses)!.label)}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="box help"><Icon name="small_help" /> {t('bugNote')}</div>
    </Modal>
  );
}
