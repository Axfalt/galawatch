import { useMemo, useState } from 'react';
import { GAME, ITEMS, RELOADS, RESOURCES, img, type ItemProto } from '../data/game';
import { fmtSigned, useI18n } from '../i18n';
import { useDrag, useDrop } from '../dnd';
import { bankLeft, itemBonuses, itemDefense } from '../engine/rules';
import type { Plan } from '../engine/types';
import type { Action } from '../state';
import { Icon, Modal } from './common';

/**
 * Sub-groups of the bank: rechargeable weapons are split by what reloads them (batteries, water…),
 * so each reload resource can be followed on its own.
 */
const SUBS = ['broken', 'used', ...RELOADS.map((r) => `emptied:${r.id}`), 'emptied', 'intact'] as const;
const subOf = (it: ItemProto) => (it.fate === 'emptied' && it.reload?.uses ? `emptied:${it.reload.uses}` : it.fate);

/** Encombrants / Autres, then Réparable / Utilisable / Rechargeable (per resource) / Intact, sorted by survival then defense. */
export function groupItems(ids: string[], plan: Plan) {
  const its = ids.map((id) => ITEMS.get(id)).filter((x): x is ItemProto => !!x);
  const sort = (a: ItemProto, b: ItemProto) => b.survival - a.survival || itemDefense(b, plan.town) - itemDefense(a, plan.town) || a.id.localeCompare(b.id);
  return [true, false].map((heavy) => ({
    heavy,
    subs: SUBS.map((sub) => ({ sub: sub as string, items: its.filter((i) => i.heavy === heavy && subOf(i) === sub).sort(sort) })).filter((s) => s.items.length),
  })).filter((g) => g.subs.length);
}

function SubHeader({ sub }: { sub: string }) {
  const { t, L } = useI18n();
  const [fate, res] = sub.split(':');
  const r = res ? RESOURCES.get(res) : undefined;
  if (r) {
    return (
      <div className="sub-h">
        <img className="icon" src={img.item(r)} alt="" />{t('sub_emptied')} · {L(r.label)}
        <span className="note">{t('sub_emptied_res_note', { res: L(r.label) })}</span>
      </div>
    );
  }
  const icon = { broken: 'Small_broken', used: 'small_x', emptied: 'small_def_broken', intact: 'small_def' }[fate] ?? 'small_def';
  const f = fate as 'broken' | 'used' | 'emptied' | 'intact';
  return <div className="sub-h"><Icon name={icon} />{t(`sub_${f}`)}<span className="note">{t(`sub_${f}_note`)}</span></div>;
}

/**
 * The day's stock (step 2 of the watch: what the day draws from the bank, to share out among its watchers), and under
 * it the bank's copies still free that day (step 3: drawn for the day when given to a watcher). `plan` is the day's view.
 */
export function Bank({ plan, onEdit }: { plan: Plan; onEdit: () => void }) {
  const { t } = useI18n();
  const left = bankLeft(plan);
  const groups = useMemo(() => groupItems(Object.keys(plan.bank), plan), [plan]);
  const drop = useDrop('bank', (p) => (p.kind === 'item' && (p.from.kind === 'watcher' || p.from.kind === 'city') ? { type: 'moveItem', itemId: p.itemId, from: p.from, to: { kind: 'bank' } } : null));
  return (
    <section className={`gw-cell ${drop.isOver ? 'drop-over' : drop.canDrop ? 'drop-ok' : ''}`} aria-labelledby="bank-h" {...drop.props}>
      <h2 id="bank-h" className="gw-h">
        <img className="icon" src={img.item(ITEMS.get('bed_#00')!)} alt="" />{t('dayStock')}
        <span className="hint"><button type="button" className="gw-btn small" onClick={onEdit}>{t('bankEdit')}</button></span>
      </h2>
      <div className="muted" style={{ margin: '0 0 6px' }}>{t('dayStockHint')} · {t('sortNote')}</div>
      <div className="gw-bank">
        {groups.length === 0 && <div className="muted">{t('dayStockEmpty')}</div>}
        {groups.map((g) => (
          <div key={String(g.heavy)} className="bank-group">
            <h3>
              <img className="icon" src={img.item(ITEMS.get(g.heavy ? 'bed_#00' : 'cutcut_#00')!)} alt="" />
              {g.heavy ? t('heavy') : t('light')}
              <span className="note">{g.heavy ? t('heavyNote') : t('lightNote')}</span>
            </h3>
            {g.subs.map((s) => (
              <div key={s.sub} className="bank-sub">
                <SubHeader sub={s.sub} />
                {s.items.map((it) => <BankRow key={it.id} plan={plan} it={it} left={left[it.id] ?? 0} />)}
              </div>
            ))}
          </div>
        ))}
      </div>
      <Reserve plan={plan} />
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
  const { L, lang } = useI18n();
  const drag = useDrag({ kind: 'item', itemId: it.id, from: { kind: city ? 'city' : 'bank' } }, left > 0);
  const d = itemDefense(it, plan.town);
  const bonus = itemBonuses(it, plan.town);
  return (
    <div className={`bank-row ${left > 0 ? '' : 'none'} ${drag.active ? 'is-dragged' : ''}`} {...drag.props} title={L(it.label)}>
      <span className="slotimg"><img className="icon" src={img.item(it)} alt="" /></span>
      <span className="nm">{L(it.label)}</span>
      {it.survival !== 0 && (
        <span className="num" style={{ color: it.survival > 0 ? 'var(--ok)' : 'var(--bad)' }}>
          {fmtSigned(-it.survival)}{lang === 'fr' ? ' ' : ''}%{it.stack ? '/u' : ''}<Icon name="small_human" />
        </span>
      )}
      <span className="num" style={{ color: 'var(--warn)' }}>
        {bonus.map((b) => <img key={b.building} className="icon" src={img.building(b.building)} alt="" title={`+${b.pct}%`} />)}
        {fmtSigned(d)}<Icon name="small_def" />
      </span>
      <span className="left">×{left}</span>
    </div>
  );
}

/** Modal to set how many of each watch item the bank holds. */
export function BankEditor({ plan, dispatch, onClose }: { plan: Plan; dispatch: (a: Action) => void; onClose: () => void }) {
  const { t, L } = useI18n();
  const [q, setQ] = useState('');
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const list = GAME.items
    .filter((it) => !q || norm(L(it.label)).includes(norm(q)))
    .sort((a, b) => (plan.bank[b.id] ?? 0 ? 1 : 0) - (plan.bank[a.id] ?? 0 ? 1 : 0) || L(a.label).localeCompare(L(b.label)));
  return (
    <Modal title={t('bankEdit')} onClose={onClose}>
      <input className="input" style={{ width: '100%', marginBottom: 8 }} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label={t('search')} />
      <div style={{ maxHeight: '60vh', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
        {list.map((it) => {
          const n = plan.bank[it.id] ?? 0;
          return (
            <div key={it.id} className="bank-row" style={{ cursor: 'default' }}>
              <span className="slotimg"><img className="icon" src={img.item(it)} alt="" /></span>
              <span className="nm">{L(it.label)}</span>
              <span className="num" style={{ color: 'var(--warn)' }}>{fmtSigned(it.def)}<Icon name="small_def" /></span>
              <button type="button" className="gw-btn small" onClick={() => dispatch({ type: 'setBank', itemId: it.id, count: n - 1 })} disabled={n === 0} aria-label={`− ${L(it.label)}`}>−</button>
              <input className="input" type="number" min={0} value={n} style={{ width: 56, minHeight: 26 }} aria-label={`${t('inBank')} : ${L(it.label)}`}
                onChange={(e) => dispatch({ type: 'setBank', itemId: it.id, count: Number(e.target.value) || 0 })} />
              <button type="button" className="gw-btn small" onClick={() => dispatch({ type: 'setBank', itemId: it.id, count: n + 1 })} aria-label={`+ ${L(it.label)}`}>+</button>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
