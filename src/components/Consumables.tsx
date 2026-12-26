import { useState, type ReactNode } from 'react';
import { BOOSTS, ITEMS, RESOURCES, img } from '../data/game';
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

/** One stock line: icon, name, −/count/+, what tonight takes and what is left. */
function StockRow({ icon, name, stock, onSet, need, title, foot }: {
  icon: string; name: string; stock: number; onSet: (n: number) => void; need: number; title?: string; foot?: ReactNode;
}) {
  const { t } = useI18n();
  const left = stock - need;
  return (
    <div className="reload-row">
      <span className="slotimg"><img className="icon" src={icon} alt="" /></span>
      <span className="nm" title={name}>{name}</span>
      <span className="ctl">
        <button type="button" className="gw-btn small" disabled={stock === 0} aria-label={`− ${name}`} onClick={() => onSet(stock - 1)}>−</button>
        <input className="input" type="number" min={0} value={stock} aria-label={`${t('inBank')} : ${name}`} onChange={(e) => onSet(Number(e.target.value))} />
        <button type="button" className="gw-btn small" aria-label={`+ ${name}`} onClick={() => onSet(stock + 1)}>+</button>
      </span>
      <span className="need" title={title}>
        {need > 0 ? <>−{need} → <b style={{ color: left < 0 ? 'var(--bad)' : left === 0 ? 'var(--warn)' : 'var(--ok)' }}>{left}</b></> : <span className="muted">-</span>}
      </span>
      {foot && <span className="nights" style={{ color: left < 0 ? 'var(--bad)' : 'var(--strip-text)' }}>{foot}</span>}
    </div>
  );
}

/**
 * Follow-up of everything the night watch uses up (worst case: zombies get past the walls):
 * batteries and water to reload emptied weapons, single-use items, items that break.
 */
export function Consumables({ plan, dispatch }: { plan: Plan; dispatch: (a: Action) => void }) {
  const { t, L, lang } = useI18n();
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
  const used = rows.filter((r) => r.fate === 'used' || r.fate === 'worn');
  const broken = rows.filter((r) => r.fate === 'broken');
  const sum = (l: { tonight: number }[]) => l.reduce((s, r) => s + r.tonight, 0);
  // what tonight costs at worst, with the verb agreeing with the count (French: 0 and 1 are singular)
  const one = (n: number) => (lang === 'fr' ? n <= 1 : n === 1);
  const nUsed = sum(used), nBroken = sum(broken);
  const total = t('consTotal', {
    used: t(one(nUsed) ? 'consDestroyed1' : 'consDestroyedN', { n: nUsed }),
    broken: t(one(nBroken) ? 'consBroken1' : 'consBrokenN', { n: nBroken }),
  });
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

  // how many objects are missing tonight, all kinds together; shown even when the block is folded
  const lack = (need: number, stock: number) => Math.max(0, need - stock);
  const short = reloads.reduce((a, n) => a + lack(n.need, n.stock), 0)
    + BOOSTS.reduce((a, b) => a + lack(boostUse[b.id] ?? 0, plan.stock?.[b.id] ?? 0), 0)
    + rows.reduce((a, r) => a + lack(r.tonight, r.stock), 0);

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
          {total}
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
          {total}
          {reloads.filter((n) => n.need > 0).map((n) => (
            <span key={n.resource}> · {n.need}<img className="icon" src={img.item(RESOURCES.get(n.resource)!)} alt={L(RESOURCES.get(n.resource)!.label)} /></span>
          ))}
        </div>
      )}

      <Sub id="reload" first icon={<img className="icon" src={img.item(RESOURCES.get('pile_#00') ?? [...RESOURCES.values()][0])} alt="" />} title={t('reloadTitle')} note={t('consReloadNote')}>
        {reloads.map((n) => {
          const r = RESOURCES.get(n.resource)!;
          return (
            <StockRow
              key={n.resource} icon={img.item(r)} name={L(r.label)} stock={n.stock} need={n.need}
              title={n.items.map((x) => `${L(ITEMS.get(x.id)!.label)} ×${x.count}`).join(', ')}
              onSet={(c) => dispatch({ type: 'setStock', resource: n.resource, count: c })}
              foot={n.free ? t('valveFree') : nightsText(n.stock, n.need)}
            />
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
