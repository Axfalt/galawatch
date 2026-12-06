import { useState, type ReactNode } from 'react';
import { BOOSTS, EMPTIES, ITEMS, RESOURCES, img } from '../data/game';
import { useI18n } from '../i18n';
import { consumption, dayStates, reloadNeeds } from '../engine/rules';
import type { Plan } from '../engine/types';
import type { Action } from '../state';
import { Icon } from './common';
import { readFold, writeFold } from '../settings';

/** Open / folded state of a part of the block, remembered in the browser (and the account). */
function useFold(key: string, open: boolean): [boolean, () => void] {
  const [v, setV] = useState(() => readFold(key, open));
  return [v, () => { writeFold(key, !v); setV(!v); }];
}

/** A sub-section header that folds its rows. */
function Sub({ id, icon, title, note, children, first }: { id: string; icon: ReactNode; title: string; note: string; children: ReactNode; first?: boolean }) {
  const [open, toggle] = useFold(`cons.${id}`, true);
  return (
    <div className="reloads" style={first ? undefined : { marginTop: 8 }}>
      <button type="button" className="sub-h fold" aria-expanded={open} onClick={toggle}>
        <span aria-hidden className="caret">{open ? '▾' : '▸'}</span>{icon}{title}<span className="note">{note}</span>
      </button>
      {open && children}
    </div>
  );
}

/**
 * One stock line: icon, name, −/count/+, what tonight takes and what is left (or `needNode`). `sub`: a line under
 * another (an ammo's weapons), `dim`: greyed icon (an empty weapon).
 */
function StockRow({ icon, name, stock, onSet, need, title, foot, needNode, sub, dim }: {
  icon: string; name: string; stock: number; onSet: (n: number) => void; need: number; title?: string; foot?: ReactNode;
  needNode?: ReactNode; sub?: boolean; dim?: boolean;
}) {
  const { t } = useI18n();
  const left = stock - need;
  return (
    <div className={`reload-row${sub ? ' sub' : ''}`} title={title}>
      <span className={`slotimg${dim ? ' empty-w' : ''}`}><img className="icon" src={icon} alt="" /></span>
      <span className="nm" title={name}>{name}</span>
      <span className="ctl">
        <button type="button" className="gw-btn small" disabled={stock === 0} aria-label={`− ${name}`} onClick={() => onSet(stock - 1)}>−</button>
        <input className="input" type="number" min={0} value={stock} aria-label={`${t('inBank')} : ${name}`} onChange={(e) => onSet(Number(e.target.value))} />
        <button type="button" className="gw-btn small" aria-label={`+ ${name}`} onClick={() => onSet(stock + 1)}>+</button>
      </span>
      <span className="need">
        {needNode !== undefined ? needNode : need > 0 ? <>−{need} → <b style={{ color: left < 0 ? 'var(--bad)' : left === 0 ? 'var(--warn)' : 'var(--ok)' }}>{left}</b></> : <span className="muted">—</span>}
      </span>
      {foot && <span className="nights" style={{ color: left < 0 ? 'var(--bad)' : 'var(--strip-text)' }}>{foot}</span>}
    </div>
  );
}

/**
 * Follow-up of everything the night watch uses up (worst case: zombies get past the walls): the ammo stock (batteries,
 * water) with the weapons it reloads (ready copies are taken first, each empty one taken costs one unit; the ones
 * carried come back empty), alcohol and drugs, single-use items, items that break.
 */
export function Consumables({ plan, dispatch }: { plan: Plan; dispatch: (a: Action) => void }) {
  const { t, L } = useI18n();
  const [open, toggle] = useFold('cons', false);
  const reloads = reloadNeeds(plan);
  // alcohol / drugs taken tonight: one per drunk / drugged watcher
  const boostUse = dayStates(plan, plan.town.day).at(-1)!.used;
  const rows = consumption(plan);
  const nightsText = (stock: number, need: number) => {
    if (need <= 0) return null;
    if (stock < need) return t('reloadShort', { n: need - stock });
    const n = Math.floor(stock / need);
    return t(n === 1 ? 'reloadNight1' : 'reloadNights', { n });
  };
  // after tonight: the units left reload the weapons the night empties how many nights in a row
  const ammoNights = (left: number, emptied: number) => {
    const k = Math.floor(left / emptied);
    return t(k === 0 ? 'ammoNights0' : k === 1 ? 'ammoNight1' : 'ammoNights', { n: k });
  };
  const used = rows.filter((r) => r.fate === 'used' || r.fate === 'worn');
  const broken = rows.filter((r) => r.fate === 'broken');
  const sum = (l: { tonight: number }[]) => l.reduce((s, r) => s + r.tonight, 0);
  const itemRow = (r: (typeof rows)[number]) => {
    const it = ITEMS.get(r.id)!;
    return (
      <StockRow
        key={r.id} icon={img.item(it)} name={L(it.label)} stock={r.stock} need={r.tonight}
        onSet={(n) => dispatch({ type: 'setBank', itemId: r.id, count: n })}
        foot={r.tonight > 0 ? (r.fate === 'broken' ? t('consRepair', { n: r.tonight }) : r.fate === 'worn' && it.reload?.emptyLabel
          ? <>{nightsText(r.stock, r.tonight)} · {t('wornInto', { item: L(it.reload.emptyLabel) })}</> : nightsText(r.stock, r.tonight)) : null}
      />
    );
  };

  // what runs short tonight, shown even when the block is folded
  const short = reloads.filter((n) => n.need > n.stock).length
    + BOOSTS.filter((b) => (boostUse[b.id] ?? 0) > (plan.stock?.[b.id] ?? 0)).length
    + rows.filter((r) => r.tonight > r.stock).length;

  return (
    <section className="gw-cell cons-block" aria-labelledby="cons-h">
      <h2 id="cons-h" className="gw-h">
        <button type="button" className="fold-h" aria-expanded={open} onClick={toggle}>
          <span aria-hidden className="caret">{open ? '▾' : '▸'}</span><Icon name="small_def_broken" />{t('consTitle')}
        </button>
        {short > 0 && <span className="hint cons-short">{t('consShort', { n: short })}</span>}
      </h2>
      {!open && plan.town.armory && (
        <div className="cons-total folded">
          {t('consTotal', { used: sum(used), broken: sum(broken) })}
          {reloads.filter((n) => n.need > 0).map((n) => (
            <span key={n.resource}> · {n.need}<img className="icon" src={img.item(RESOURCES.get(n.resource)!)} alt={L(RESOURCES.get(n.resource)!.label)} /></span>
          ))}
        </div>
      )}
      {open && <>
      <p className="muted" style={{ margin: '0 0 6px' }}>{t('consNote')}</p>
      {!plan.town.armory && <div className="warn" style={{ marginBottom: 6 }}><Icon name="small_warning" />{t('consNoArmory')}</div>}
      {plan.town.armory && (
        <div className="cons-total">
          {t('consTotal', { used: sum(used), broken: sum(broken) })}
          {reloads.filter((n) => n.need > 0).map((n) => (
            <span key={n.resource}> · {n.need}<img className="icon" src={img.item(RESOURCES.get(n.resource)!)} alt={L(RESOURCES.get(n.resource)!.label)} /></span>
          ))}
        </div>
      )}

      <Sub id="reload" first icon={<img className="icon" src={img.item(RESOURCES.get('pile_#00') ?? [...RESOURCES.values()][0])} alt="" />} title={t('reloadTitle')} note={t('consReloadNote')}>
        {reloads.map((n) => {
          const r = RESOURCES.get(n.resource)!;
          const left = n.stock - n.need;
          // tonight's reloads, then what reloading the weapons the night empties leaves
          const foot = n.free ? t('valveFree') : left < 0 ? t('reloadShort', { n: -left })
            : n.emptied > 0 ? <>{t('ammoEmptied', { n: n.emptied })} · {ammoNights(left, n.emptied)}</> : null;
          return (
            <div key={n.resource} className="ammo">
              <StockRow
                icon={img.item(r)} name={L(r.label)} stock={n.stock} need={n.need}
                title={n.items.length ? `${t('ammoReloadTip')} ${n.items.map((x) => `${L(ITEMS.get(x.id)!.label)} ×${x.count}`).join(', ')}` : undefined}
                onSet={(c) => dispatch({ type: 'setStock', resource: n.resource, count: c })}
                foot={foot}
              />
              {n.weapons.map((w) => {
                const e = EMPTIES.get(w.empty)!;
                const parts = [t('ammoReady', { n: w.ready })];
                if (w.reloaded) parts.push(t('ammoReloaded', { n: w.reloaded }));
                if (w.dry) parts.push(t('ammoDry', { n: w.dry }));
                if (w.emptied) parts.push(t('ammoBackEmpty', { n: w.emptied }));
                return (
                  <StockRow
                    key={w.empty} sub dim={!e.item} icon={img.item(e)} name={L(e.label)} stock={w.emptyCount} need={w.reloaded}
                    title={t('ammoEmptyTip', { item: L(ITEMS.get(w.id)!.label) })}
                    needNode={w.reloaded > 0 && !n.free
                      ? <>−{w.reloaded}<img className="icon" src={img.item(r)} alt={L(r.label)} /></>
                      : <span className="muted">—</span>}
                    onSet={(c) => dispatch(e.item ? { type: 'setBank', itemId: e.id, count: c } : { type: 'setStock', resource: e.id, count: c })}
                    foot={parts.join(' · ')}
                  />
                );
              })}
            </div>
          );
        })}
      </Sub>

      <Sub id="boost" icon={<img className="icon" src={img.item(BOOSTS[0])} alt="" />} title={t('boostTitle')} note={t('boostNote')}>
        {BOOSTS.map((b) => {
          const stock = plan.stock?.[b.id] ?? 0;
          return (
            <StockRow
              key={b.id} icon={img.item(b)} name={L(b.label)} stock={stock} need={boostUse[b.id] ?? 0}
              title={b.members?.map((m) => L(m.label)).join(', ')}
              onSet={(c) => dispatch({ type: 'setStock', resource: b.id, count: c })}
              foot={nightsText(stock, boostUse[b.id] ?? 0)}
            />
          );
        })}
      </Sub>

      {[['used', used], ['broken', broken]].map(([fate, list]) => (
        <Sub key={fate as string} id={fate as string}
          icon={<Icon name={fate === 'used' ? 'small_x' : 'Small_broken'} />}
          title={t(fate === 'used' ? 'sub_used' : 'sub_broken')} note={t(fate === 'used' ? 'sub_used_note' : 'sub_broken_note')}>
          {(list as typeof rows).length === 0 && <div className="muted" style={{ padding: '2px 4px' }}>{t('consEmpty')}</div>}
          {(list as typeof rows).map(itemRow)}
        </Sub>
      ))}
      </>}
    </section>
  );
}
