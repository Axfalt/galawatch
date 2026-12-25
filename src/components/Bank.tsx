import { useMemo, useState, type ReactNode } from 'react';
import { GAME, ITEMS, RELOADS, RESOURCES, img, type ItemProto } from '../data/game';
import { fmtSigned, useI18n } from '../i18n';
import { useDrag, useDrop } from '../dnd';
import { bankLeft, bankable, heldInBank, itemBonuses, itemDefense } from '../engine/rules';
import type { Held, Plan, Town } from '../engine/types';
import type { Action } from '../state';
import { Icon, Modal } from './common';
import { readFold, writeFold } from '../settings';

/**
 * Sub-groups of the bank: rechargeable weapons are split by what reloads them (batteries, water…),
 * so each reload resource can be followed on its own.
 */
const SUBS: string[] = ['broken', 'used', 'worn', ...RELOADS.map((r) => `emptied:${r.id}`), 'emptied', 'intact'];
/** Town stock (Ville tab): repairable, reloadable by battery then water, single-use, worn, then the rest. */
const CITY_SUBS: string[] = ['broken', ...RELOADS.map((r) => `emptied:${r.id}`), 'used', 'worn', 'emptied', 'intact'];
const subOf = (it: ItemProto) => (it.fate === 'emptied' && it.reload?.uses ? `emptied:${it.reload.uses}` : it.fate);

/** Top-level groups: bags (Caddie included), then Encombrants, then the other items. */
export type GroupKind = 'bags' | 'heavy' | 'light';
const kindOf = (it: ItemProto): GroupKind => (it.bag ? 'bags' : it.heavy ? 'heavy' : 'light');

/**
 * Sacs et contenants / Encombrants / Autres, then Réparable / Utilisable / Rechargeable (per resource) / Intact,
 * sorted by slots added, survival, then defense.
 */
export function groupItems(ids: string[], plan: Plan, subs = SUBS, first?: (it: ItemProto) => boolean) {
  const its = ids.map((id) => ITEMS.get(id)).filter((x): x is ItemProto => !!x);
  const sort = (a: ItemProto, b: ItemProto) => (first ? Number(first(b)) - Number(first(a)) : 0)
    || (b.bag?.slots ?? 0) - (a.bag?.slots ?? 0) || b.survival - a.survival
    || itemDefense(b, plan.town) - itemDefense(a, plan.town) || a.id.localeCompare(b.id);
  return (['bags', 'heavy', 'light'] as const).map((kind) => ({
    kind,
    subs: subs.map((sub) => ({ sub, items: its.filter((i) => kindOf(i) === kind && subOf(i) === sub).sort(sort) })).filter((s) => s.items.length),
  })).filter((g) => g.subs.length);
}

/** A watcher's items in a steady order: the heavy ones first (Caddie included), then the bank's order. */
export function sortCarried(items: Record<string, number>, plan: Plan): [ItemProto, number][] {
  const its = groupItems(Object.keys(items), plan).flatMap((g) => g.subs.flatMap((s) => s.items));
  return [...its.filter((it) => it.heavy), ...its.filter((it) => !it.heavy)].map((it) => [it, items[it.id]]);
}

/** Title of a sub-group (a fate, or `emptied:<resource>`): icon, name, then a note (`bare`: without). */
export function SubTitle({ sub, bare }: { sub: string; bare?: boolean }) {
  const { t, L } = useI18n();
  const [fate, res] = sub.split(':');
  const r = res ? RESOURCES.get(res) : undefined;
  if (r) {
    return (
      <>
        <img className="icon" src={img.item(r)} alt="" />{t('sub_emptied')} · {L(r.label)}
        {!bare && <span className="note">{t('sub_emptied_res_note', { res: L(r.label) })}</span>}
      </>
    );
  }
  const icon = { broken: 'Small_broken', used: 'small_x', worn: 'small_def_broken', emptied: 'small_def_broken', intact: 'small_def' }[fate] ?? 'small_def';
  const f = fate as 'broken' | 'used' | 'worn' | 'emptied' | 'intact';
  return <><Icon name={icon} />{t(`sub_${f}`)}{!bare && <span className="note">{t(`sub_${f}_note`)}</span>}</>;
}

/** Title of a top-level group (Sacs et contenants / Encombrants / Autres objets): icon, name, then a note if any (`bare`: without). */
export function GroupTitle({ kind, bare }: { kind: GroupKind; bare?: boolean }) {
  const { t } = useI18n();
  const { icon, name, note }: { icon: string; name: string; note?: string } = {
    bags: { icon: img.item(ITEMS.get('bag_#00')!), name: t('bags'), note: t('bagsNote') },
    heavy: { icon: img.item(ITEMS.get('bed_#00')!), name: t('heavy'), note: t('heavyNote') },
    light: { icon: img.item(ITEMS.get('cutcut_#00')!), name: t('light') },
  }[kind];
  return <><img className="icon" src={icon} alt="" />{name}{note && !bare && <span className="note">{note}</span>}</>;
}

function SubHeader({ sub }: { sub: string }) {
  return <div className="sub-h"><SubTitle sub={sub} /></div>;
}

/** Open / folded state of a part of the day's stock, remembered (the key keeps to the account settings' characters). */
function useBankFold(key: string): [boolean, () => void] {
  const k = `bank.${key}`.replace(/[^\w.-]/g, '-');
  const [open, setOpen] = useState(() => readFold(k, true));
  return [open, () => { writeFold(k, !open); setOpen(!open); }];
}

/** A top-level group of the day's stock (Sacs et contenants / Encombrants / Autres objets): click its title to fold it. */
function FoldGroup({ kind, count, children }: { kind: GroupKind; count: number; children: ReactNode }) {
  const [open, toggle] = useBankFold(kind);
  return (
    <div className={`bank-group ${open ? '' : 'folded'}`}>
      <h3>
        <button type="button" className="fold-btn" aria-expanded={open} onClick={toggle}>
          <span aria-hidden className="caret">{open ? '▾' : '▸'}</span><GroupTitle kind={kind} bare={!open} />
          {!open && <span className="count">×{count}</span>}
        </button>
      </h3>
      {open && children}
    </div>
  );
}

/** A sub-group (Réparable / Utilisable / Rechargeable… / Intact): click its title to fold it. */
function FoldSub({ kind, sub, count, children }: { kind: GroupKind; sub: string; count: number; children: ReactNode }) {
  const [open, toggle] = useBankFold(`${kind}.${sub}`);
  return (
    <div className="bank-sub">
      <button type="button" className="sub-h fold-btn" aria-expanded={open} onClick={toggle}>
        <span aria-hidden className="caret">{open ? '▾' : '▸'}</span><SubTitle sub={sub} bare={!open} />
        {!open && <span className="count">×{count}</span>}
      </button>
      {open && children}
    </div>
  );
}

/**
 * The day's stock (step 2 of the watch: what the day draws from the bank, to share out among its watchers), and under
 * it the bank's copies still free that day (step 3: drawn for the day when given to a watcher). `plan` is the day's view.
 */
export function Bank({ plan, onEdit, simple }: {
  plan: Plan; onEdit: () => void;
  /** simple mode: no draws, the stock is the whole bank (from MyHordes, or set by hand); shown: the copies still free */
  simple?: boolean;
}) {
  const { t } = useI18n();
  const left = bankLeft(plan);
  if (simple) for (const [id, r] of Object.entries(plan.view?.reserve ?? {})) left[id] = (left[id] ?? 0) + r;
  const ids = simple ? Object.keys(plan.view?.city ?? plan.bank) : Object.keys(plan.bank);
  const groups = useMemo(() => groupItems(ids, plan), [ids.join(), plan]);
  const drop = useDrop('bank', (p) => (p.kind === 'item' && (p.from.kind === 'watcher' || p.from.kind === 'city') ? { type: 'moveItem', itemId: p.itemId, from: p.from, to: { kind: 'bank' } } : null));
  return (
    <section className={`gw-cell ${drop.isOver ? 'drop-over' : drop.canDrop ? 'drop-ok' : ''}`} aria-labelledby="bank-h" {...drop.props}>
      <h2 id="bank-h" className="gw-h">
        <img className="icon" src={img.item(ITEMS.get('bed_#00')!)} alt="" />{t('dayStock')}
        <span className="hint"><button type="button" className="gw-btn small" onClick={onEdit}>{t('bankEdit')}</button></span>
      </h2>
      <div className="muted" style={{ margin: '0 0 6px' }}>
        {simple ? t(plan.game ? 'bankSimpleLive' : 'bankSimpleHand') : t('dayStockHint')} · {t('sortNote')}
      </div>
      <div className="gw-bank">
        {groups.length === 0 && <div className="muted">{simple ? t(plan.game ? 'bankSimpleEmptyLive' : 'bankSimpleEmpty') : t('dayStockEmpty')}</div>}
        {groups.map((g) => {
          const free = (items: ItemProto[]) => items.reduce((n, it) => n + Math.max(0, left[it.id] ?? 0), 0);
          return (
            <FoldGroup key={g.kind} kind={g.kind} count={free(g.subs.flatMap((s) => s.items))}>
              {g.subs.map((s) => (
                <FoldSub key={s.sub} kind={g.kind} sub={s.sub} count={free(s.items)}>
                  {s.items.map((it) => <BankRow key={it.id} plan={plan} it={it} left={left[it.id] ?? 0} />)}
                </FoldSub>
              ))}
            </FoldGroup>
          );
        })}
      </div>
      {!simple && <Reserve plan={plan} />}
      <p className="muted" style={{ margin: '8px 0 0' }}>{t('bankFoot')}</p>
    </section>
  );
}

/** The bank's copies still free on the day (no other day needs them): drag one onto a watcher to draw it. */
function Reserve({ plan }: { plan: Plan }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const reserve = plan.view?.reserve ?? {};
  const groups = useMemo(() => groupItems(Object.keys(reserve), plan), [reserve, plan]);
  const count = Object.values(reserve).reduce((a, n) => a + n, 0);
  // a watcher's item or the day's stock dropped here goes back to the bank (no longer drawn that day)
  // (a reserve item dropped back on the reserve does nothing, rather than reaching the day's stock around it)
  const drop = useDrop('reserve', (p) => {
    if (p.kind !== 'item') return null;
    if (p.from.kind === 'city') return { refuse: 'refuse_none' };
    return { type: 'moveItem', itemId: p.itemId, from: p.from, to: { kind: 'city' } };
  });
  return (
    <div className={`reserve ${drop.canDrop ? (drop.isOver ? 'drop-over' : 'drop-ok') : ''}`} {...drop.props}>
      <button type="button" className="sub-h fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden className="caret">{open || drop.canDrop ? '▾' : '▸'}</span>{t('cityReserve')} ({count})
        <span className="note">{drop.canDrop ? t('reserveDrop') : t('cityReserveNote')}</span>
      </button>
      {(open || drop.canDrop) && (
        <div className="gw-bank">
          <div className="muted" style={{ margin: '2px 0 4px' }}>{t('cityReserveHint')}</div>
          {groups.length === 0 && <div className="muted">{t('reserveEmpty')}</div>}
          {groups.flatMap((g) => g.subs.flatMap((s) => s.items)).map((it) => <BankRow key={it.id} plan={plan} it={it} left={reserve[it.id] ?? 0} city />)}
        </div>
      )}
    </div>
  );
}

function BankRow({ plan, it, left, city }: { plan: Plan; it: ItemProto; left: number; city?: boolean }) {
  const { L } = useI18n();
  const drag = useDrag({ kind: 'item', itemId: it.id, from: { kind: city ? 'city' : 'bank' } }, left > 0);
  return (
    <div className={`bank-row ${left > 0 ? '' : 'none'} ${drag.active ? 'is-dragged' : ''}`} {...drag.props} title={L(it.label)}>
      <span className="slotimg"><img className="icon" src={img.item(it)} alt="" /></span>
      <span className="nm">{L(it.label)}</span>
      <ItemStats it={it} town={plan.town} />
      {plan.game?.held && <BankHeld held={plan.game.held} items={[it]} />}
      <span className="left">×{left}</span>
    </div>
  );
}

/**
 * With MyHordes: the copies of these items the game's bank really holds (summed), and that count as words:
 * "2 ready · 1 empty · 1 broken" (ready always said when nothing else is).
 */
function useHeld(held: Record<string, Held>, items: ItemProto[]) {
  const { t, lang } = useI18n();
  const n = { ready: 0, empty: 0, broken: 0 };
  for (const it of items) {
    const h = heldInBank(held, it);
    n.ready += h.ready; n.empty += h.empty; n.broken += h.broken;
  }
  const word = (k: number, key: 'heldReady' | 'heldEmpty' | 'heldBroken') => `${k} ${t(key)}${lang === 'fr' && k > 1 ? 's' : ''}`;
  const text = [
    ...(n.ready || (!n.empty && !n.broken) ? [word(n.ready, 'heldReady')] : []),
    ...(n.empty ? [word(n.empty, 'heldEmpty')] : []),
    ...(n.broken ? [word(n.broken, 'heldBroken')] : []),
  ].join(' · ');
  return { ...n, text };
}

/**
 * Next to an item's defense, with MyHordes: the ready copies in the game's bank, then (+N) the empty or broken ones,
 * summed over `items` (a row of the arms table can group several).
 */
export function BankHeld({ held, items }: { held: Record<string, Held>; items: ItemProto[] }) {
  const { t } = useI18n();
  const h = useHeld(held, items);
  const other = h.empty + h.broken;
  return (
    <span className="num held" title={`${t('heldTip')} : ${h.text}`}>
      {t('heldBank')} {h.ready}{other > 0 && <small>+{other}</small>}
    </span>
  );
}

/**
 * What an item does on the watch, in the town given: the change to the death chance (if any; green when it lowers it)
 * and the defense, with the buildings that raise it.
 */
export function ItemStats({ it, town }: { it: ItemProto; town: Town }) {
  const { t, lang } = useI18n();
  const d = itemDefense(it, town);
  const bonus = itemBonuses(it, town);
  return (
    <>
      {it.survival !== 0 && (
        <span className="num" style={{ color: it.survival > 0 ? 'var(--ok)' : 'var(--bad)' }}>
          {fmtSigned(-it.survival)}{lang === 'fr' ? ' ' : ''}%<Icon name="small_human" />
        </span>
      )}
      {it.bag && (
        <span className="num" style={{ color: 'var(--ok)' }} title={t('bagGain', { n: it.bag.slots - 1, slots: it.bag.slots })}>
          +{it.bag.slots - 1}<img className="icon" src={img.item(ITEMS.get('bag_#00')!)} alt="" />
        </span>
      )}
      {(!it.bag || it.def !== 0) && (
        <span className="num" style={{ color: 'var(--warn)' }}>
          {bonus.map((b) => <img key={b.building} className="icon" src={img.building(b.building)} alt="" title={`+${b.pct}%`} />)}
          {fmtSigned(d)}<Icon name="small_def" />
        </span>
      )}
    </>
  );
}

/** Modal to set how many of each watch item the bank holds (same list as the Ville tab's block). */
export function BankEditor({ plan, dispatch, onClose }: { plan: Plan; dispatch: (a: Action) => void; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal title={t('bankEdit')} onClose={onClose}>
      <ItemStock plan={plan} dispatch={dispatch} all />
    </Modal>
  );
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * The town's stock, set by hand (Ville tab): watch items, then consumables. With MyHordes connected the counts come
 * from the game's bank; a count changed by hand shows the game's under it, with a button to go back to it.
 */
export function CityStock({ plan, dispatch }: { plan: Plan; dispatch: (a: Action) => void }) {
  const { t, L } = useI18n();
  return (
    <section className="gw-cell" aria-labelledby="city-h">
      <h2 id="city-h" className="gw-h"><img className="icon" src={img.item(ITEMS.get('bed_#00')!)} alt="" />{t('cityStockTitle')}</h2>
      <p className="muted" style={{ marginTop: 0 }}>{plan.game ? t('cityStockLive') : t('cityStockHand')}</p>
      <div className="sub-h city-sub"><Icon name="small_def" />{t('cityStockItems')}</div>
      <ItemStock plan={plan} dispatch={dispatch} />
      <div className="sub-h city-sub"><img className="icon" src={img.item(RESOURCES.get('pile_#00') ?? RELOADS[0])} alt="" />{t('consumablesTitle')}</div>
      <div className="city-list">
        {[...RESOURCES.values()].map((r) => (
          <StockLine key={r.id} icon={img.item(r)} name={L(r.label)} n={plan.stock?.[r.id] ?? 0} game={plan.game?.stock[r.id]}
            title={r.members ? r.members.map((m) => L(m.label)).join(', ') : undefined}
            onSet={(count) => dispatch({ type: 'setStock', resource: r.id, count })} />
        ))}
      </div>
    </section>
  );
}

/**
 * Watch items of the bank, each with its count. `all`: every item (search to narrow); otherwise the ones the bank or
 * the game has, unless "items at 0" is ticked (remembered); searching shows every item that matches, to add one.
 */
function ItemStock({ plan, dispatch, all }: { plan: Plan; dispatch: (a: Action) => void; all?: boolean }) {
  const { t, L } = useI18n();
  const [q, setQ] = useState('');
  const [zero, setZero] = useState(() => readFold('cityStock.zero', false));
  const has = (id: string) => (plan.bank[id] ?? 0) > 0 || (plan.game?.bank[id] ?? 0) > 0;
  const ids = GAME.items.filter((it) => bankable(it.id) && (q ? norm(L(it.label)).includes(norm(q)) : all || zero || has(it.id))).map((it) => it.id);
  // Encombrants / Autres, then by what the watch does to them; in each, the ones the bank has first
  const groups = groupItems(ids, plan, CITY_SUBS, (it) => has(it.id));
  return (
    <>
      <input className="input" style={{ width: '100%', margin: '4px 0 6px', boxSizing: 'border-box' }} placeholder={t('search')} value={q}
        onChange={(e) => setQ(e.target.value)} autoFocus={all} aria-label={t('search')} />
      {!all && (
        <label className="check city-zero">
          <input type="checkbox" checked={zero} onChange={(e) => { setZero(e.target.checked); writeFold('cityStock.zero', e.target.checked); }} />
          {t('cityStockZero')}
        </label>
      )}
      <div className="city-list" style={all ? { maxHeight: '60vh', overflow: 'auto' } : undefined}>
        {ids.length === 0 && <div className="muted">{q ? t('cityStockNoMatch') : t('bankEmpty')}</div>}
        {groups.map((g) => [
          <h3 key={`h${g.kind}`} className="city-group"><GroupTitle kind={g.kind} /></h3>,
          ...g.subs.flatMap((s) => [
            <div key={`s${g.kind}${s.sub}`} className="city-subgroup"><SubHeader sub={s.sub} /></div>,
            ...s.items.map((it) => (
              <StockLine key={it.id} icon={img.item(it)} name={L(it.label)} n={plan.bank[it.id] ?? 0} game={plan.game ? plan.game.bank[it.id] ?? 0 : undefined}
                extra={<span className="num" style={{ color: 'var(--warn)' }}>{fmtSigned(it.def)}<Icon name="small_def" /></span>}
                onSet={(count) => dispatch({ type: 'setBank', itemId: it.id, count })} />
            )),
          ]),
        ])}
      </div>
    </>
  );
}

/** One count of the town's stock: −, the count, +; when it differs from the game's, the game's count under it. */
function StockLine({ icon, name, n, game, extra, title, onSet }: {
  icon: string; name: string; n: number; game?: number; extra?: ReactNode; title?: string; onSet: (n: number) => void;
}) {
  const { t } = useI18n();
  const changed = game !== undefined && game !== n;
  return (
    <div className={`bank-row city-row ${changed ? 'changed' : ''}`} style={{ cursor: 'default' }} title={title ?? name}>
      <span className="slotimg"><img className="icon" src={icon} alt="" /></span>
      <span className="nm">{name}</span>
      {extra}
      <span className="ctl">
        <button type="button" className="gw-btn small" onClick={() => onSet(n - 1)} disabled={n === 0} aria-label={`− ${name}`}>−</button>
        <span className="cnt">
          <input className="input" type="number" min={0} value={n} aria-label={`${t('inBank')} : ${name}`} onChange={(e) => onSet(Number(e.target.value) || 0)} />
          {changed && <small className="game" title={t('cityStockGame', { n: game })}>{t('cityStockGameShort', { n: game })}</small>}
        </span>
        <button type="button" className="gw-btn small" onClick={() => onSet(n + 1)} aria-label={`+ ${name}`}>+</button>
        {changed && <button type="button" className="gw-x" title={t('cityStockReset', { n: game })} aria-label={`${t('cityStockReset', { n: game })} : ${name}`} onClick={() => onSet(game)}>↺</button>}
      </span>
    </div>
  );
}
