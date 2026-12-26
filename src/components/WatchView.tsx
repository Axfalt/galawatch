import { useMemo, useState } from 'react';
import { ITEMS, RESOURCES, STATUSES, img } from '../data/game';
import { fmtPct, fmtSigned, useI18n, watchesLabel } from '../i18n';
import { useDnd, useDrag, useDrop, type Payload, type Resolution } from '../dnd';
import { BATH, PLAN_STATUSES, SEASON_MAX_DAYS, SURVIVAL_STATUSES, statusRefusal, fullTownDef, bankLeft, bankable, canCarry, carrySlots, usedSlots, personalRefusal, computeWatch, computeWatcher, fitWatch, itemDefense, itemOutcome, type WatchTotals } from '../engine/rules';
import type { Citizen, Plan, Watcher } from '../engine/types';
import { giveHeavy, reducer, transferStatus, type Action } from '../state';
import { Icon, StatusChip, WornInto, riskColor } from './common';
import { Bank, sortCarried } from './Bank';
import { Consumables } from './Consumables';
import { SurvivalBlock } from './Survival';
import { TonightTown } from './TonightTown';

/** Statuses offered in the palette, in a useful order (wounds are all the same: wound1 stands for them). */
const PALETTE = ['drunk', 'drugged', 'tamer_guard_1', 'tamer_guard_2', 'immune', 'good_smell', 'hungover', 'addict', 'terror', 'wound1', 'healed', 'infection', 'thirst1', 'thirst2', 'ghoul'];

interface Props {
  plan: Plan;
  dispatch: (a: Action) => void;
  onDetails: (id: string) => void;
  onEditCitizen: (id: string | null) => void;
  onEditBank: () => void;
  /** the plan's start day; plan.town.day is the day shown (later = projection from the season plan) */
  today: number;
  /** the day the town is at (currentDay) */
  current: number;
  onDay: (day: number) => void;
  /** the plan de veille being edited, when the town has several */
  planName?: string;
  /** simple mode: tonight only (no day switcher, no scenarios), tonight's town edited here; `synced`: from MyHordes */
  simple?: { synced: boolean };
}

export function WatchView({ plan, planName, simple, dispatch, today, current, onDay, onDetails, onEditCitizen, onEditBank }: Props) {
  const { t } = useI18n();
  const { over } = useDnd();
  const totals = useMemo(() => computeWatch(plan), [plan]);
  const preview = useMemo(() => {
    const a = over?.res && !('refuse' in over.res) ? over.res : null;
    return a ? computeWatch(reducer(plan, a)) : null;
  }, [over, plan]);
  const byId = new Map(plan.citizens.map((c) => [c.id, c]));
  const closed = totals.cap === 0;
  const future = plan.town.day > today;

  return (
    <>
      {simple ? <TonightTown plan={plan} dispatch={dispatch} synced={simple.synced} /> : (
        <>
          <DayBar day={plan.town.day} today={today} current={current} onDay={onDay} planName={planName} />
          <ScenarioBar plan={plan} totals={totals} dispatch={dispatch} />
        </>
      )}
      <Summary plan={plan} totals={totals} preview={preview} />
      <div className="layout three">
        <div className="main">
          <Roster plan={plan} onEditCitizen={onEditCitizen} />
          {/* pinned under the menu bar: with many watchers, the cards at the bottom can still receive statuses and items */}
          <div className="watch-pin">
            <SurvivalBlock plan={plan} day={plan.town.day} left />
            {!future && <Palette />}
          </div>
          <section className="gw-cell" aria-labelledby="watch-h">
            <h2 id="watch-h" className="gw-h">
              <Icon name="small_human" />{t('watchers')} <span style={{ fontVariant: 'normal' }}>{totals.count}/{totals.cap}</span>
              <span className="hint">
                <button type="button" className="gw-btn small" onClick={() => dispatch({ type: 'clearWatch' })} disabled={!plan.watch.length}>{t('clearWatch')}</button>
              </span>
            </h2>
            {closed && <div className="warn" style={{ marginBottom: 8 }}><Icon name="small_warning" />{t('watchClosed')}</div>}
            {!plan.town.armory && plan.watch.length > 0 && <div className="warn" style={{ marginBottom: 8 }}><Icon name="small_warning" />{t('warn_noArmory')}</div>}
            <div className="cards">
              {plan.watch.map((w) => {
                const c = byId.get(w.citizenId);
                return c ? <WatcherCard key={w.citizenId} plan={plan} citizen={c} watcher={w} totals={totals} future={future} onDetails={onDetails} onEdit={() => onEditCitizen(c.id)} dispatch={dispatch} /> : null;
              })}
              {!closed && <EmptySlot plan={plan} />}
            </div>
          </section>
        </div>
        <aside className="side">
          <Bank plan={plan} onEdit={onEditBank} simple={!!simple} />
        </aside>
        <aside className="cons">
          <Consumables plan={plan} dispatch={dispatch} />
        </aside>
      </div>
    </>
  );
}

// ---------- day switcher ----------
function DayBar({ day, today, current, onDay, planName }: { day: number; today: number; current: number; onDay: (d: number) => void; planName?: string }) {
  const { t } = useI18n();
  // projected from the plan's start day (the days after it, past ones included)
  const future = day > today;
  return (
    <div className={`daybar ${future ? 'future' : ''}`}>
      <button type="button" className="gw-btn small" disabled={!future} aria-label={t('dayPrev')} title={t('dayPrev')} onClick={() => onDay(day - 1)}>◀</button>
      <span className="d">{t('day')} {day}{day === current && <small> · {t('today')}</small>}</span>
      <button type="button" className="gw-btn small" disabled={day >= today + SEASON_MAX_DAYS - 1} aria-label={t('dayNext')} title={t('dayNext')} onClick={() => onDay(day + 1)}>▶</button>
      {day !== current && <button type="button" className="gw-btn small" onClick={() => onDay(current)}>{t('dayBack')}</button>}
      {future && <span className="muted note">{t('dayProjected')}</span>}
      {planName && <span className="plan-name" title={t('planOf')}>{t('planOf')} : <b>{planName}</b></span>}
    </div>
  );
}

// ---------- scenarios ----------
const letter = (i: number) => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26)) : '');

/** Versions of this day's watch: the active one is the one the watch plan uses; the others wait on the side. */
function ScenarioBar({ plan, totals, dispatch }: { plan: Plan; totals: WatchTotals; dispatch: (a: Action) => void }) {
  const { t, lang } = useI18n();
  const day = plan.town.day;
  const firstName = t('scenarioName', { x: 'A' });
  const set = plan.scenarios?.[day];
  const list = set?.list ?? [{ name: firstName, watch: plan.watch }];
  const active = set?.active ?? 0;
  const [renaming, setRenaming] = useState<string | null>(null);
  const nextName = () => {
    const used = new Set(list.map((s) => s.name));
    for (let i = 0; ; i++) { const n = t('scenarioName', { x: letter(i) }); if (!used.has(n)) return n; }
  };
  const num = (x: number) => x.toFixed(2).replace('.', lang === 'fr' ? ',' : '.');
  return (
    <div className="scenbar" role="tablist" aria-label={t('scenarios')}>
      <span className="lbl" title={t('scenarioHint')}>{t('scenarios')}</span>
      {list.map((s, i) => {
        // another scenario gets the day's stock and what the bank can spare
        const pool = { ...plan.bank };
        for (const [id, r] of Object.entries(plan.view?.reserve ?? {})) pool[id] = (pool[id] ?? 0) + r;
        const tot = i === active ? totals : computeWatch({ ...plan, watch: fitWatch(s.watch, { ...plan, bank: pool }) });
        const cov = Math.round(tot.coverage * 100);
        const on = i === active;
        return (
          <span key={i} className={`scen ${on ? 'on' : ''}`}>
            {on && renaming !== null ? (
              <input
                className="input" autoFocus value={renaming} aria-label={t('scenarioRename')}
                onChange={(e) => setRenaming(e.target.value)}
                onBlur={() => { dispatch({ type: 'scenarioRename', day, index: i, name: renaming, firstName }); setRenaming(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }}
              />
            ) : (
              <button type="button" role="tab" aria-selected={on} className="nm" title={on ? t('scenarioRename') : t('scenarioOpen')}
                onClick={() => (on ? setRenaming(s.name) : dispatch({ type: 'scenarioSwitch', day, index: i }))}>
                {s.name}
              </button>
            )}
            <span className="st">
              {tot.total} {lang === 'fr' ? 'déf' : 'def'} · {tot.need ? fmtPct(lang, cov) : '-'} · {num(tot.expectedDeaths)}<Icon name="death" alt={t('sumDeaths')} /> · {tot.count}<Icon name="small_human" alt={t('sumWatchers')} />
            </span>
            {list.length > 1 && (
              <button type="button" className="gw-x" aria-label={`${t('scenarioDelete')} : ${s.name}`} title={t('scenarioDelete')}
                onClick={() => { if (confirm(t('scenarioDeleteConfirm', { name: s.name }))) dispatch({ type: 'scenarioDelete', day, index: i }); }}>✕</button>
            )}
          </span>
        );
      })}
      <button type="button" className="gw-btn small" title={t('scenarioCopyTitle')} onClick={() => dispatch({ type: 'scenarioNew', day, copy: true, name: nextName(), firstName })}>{t('scenarioCopy')}</button>
      <button type="button" className="gw-btn small" title={t('scenarioEmptyTitle')} onClick={() => dispatch({ type: 'scenarioNew', day, copy: false, name: nextName(), firstName })}>{t('scenarioEmpty')}</button>
    </div>
  );
}

// ---------- summary ----------
function Summary({ plan, totals, preview }: { plan: Plan; totals: WatchTotals; preview: WatchTotals | null }) {
  const { t, lang } = useI18n();
  const { town } = plan;
  const cov = Math.round(totals.coverage * 100);
  const covColor = totals.need === 0 || cov >= 100 ? 'var(--ok)' : cov >= 85 ? 'var(--warn)' : 'var(--bad)';
  const ghost = (a: number, b: number | undefined, fmt = (x: number) => String(x)) =>
    b !== undefined && b !== a ? <span className="ghost">→ {fmt(b)}</span> : null;
  const deaths = (x: number) => x.toFixed(2).replace('.', lang === 'fr' ? ',' : '.');
  return (
    <div className="tiles" aria-live="polite">
      <div className="tile"><div className="lbl"><Icon name="small_zombie" />{t('sumAttack')}</div><div className="val">{town.attackMin === town.attackMax ? town.attackMax : `${town.attackMin}–${town.attackMax}`}</div></div>
      <div className="tile"><div className="lbl"><Icon name="small_def" />{t('sumTownDef')}</div><div className="val">{fullTownDef(town)}{(town.dump ?? 0) > 0 && <small>{t('dumpOf', { n: town.dump ?? 0 })}</small>}</div></div>
      <div className="tile">
        <div className="lbl"><Icon name="small_zombie" />{t('sumNeed')}</div>
        <div className="val" style={{ color: 'var(--warn)' }}>{totals.need}{totals.need === 0 && <small>{t('noNeed')}</small>}</div>
      </div>
      <div className="tile">
        <div className="lbl"><Icon name="small_def" />{t('sumWatch')}</div>
        <div className="val">{totals.total}{ghost(totals.total, preview?.total)}{totals.scale > 1 && <small>({totals.raw} ×{String(totals.scale).replace('.', lang === 'fr' ? ',' : '.')})</small>}
          {totals.undealt > 0 && <small>{t('watchUndealt', { n: totals.undealt })}</small>}</div>
      </div>
      <div className="tile">
        <div className="lbl">{t('sumCoverage')}</div>
        <div className="val" style={{ color: covColor }}>{totals.need ? fmtPct(lang, cov) : '-'}{preview && totals.need ? ghost(cov, Math.round(preview.coverage * 100), (x) => fmtPct(lang, x)) : null}</div>
        <div className="bar"><span style={{ width: `${Math.min(100, cov)}%`, background: covColor }} /></div>
      </div>
      <div className="tile">
        <div className="lbl"><Icon name="death" />{t('sumDeaths')}</div>
        <div className="val">{deaths(totals.expectedDeaths)}{preview ? ghost(Number(deaths(totals.expectedDeaths).replace(',', '.')), Number(preview.expectedDeaths.toFixed(2)), (x) => deaths(x)) : null}<small>{totals.count} {t('sumWatchers').toLowerCase()}</small></div>
      </div>
    </div>
  );
}

// ---------- roster ----------
function Roster({ plan, onEditCitizen }: { plan: Plan; onEditCitizen: (id: string | null) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const inWatch = new Set(plan.watch.map((w) => w.citizenId));
  const free = plan.citizens.filter((c) => !inWatch.has(c.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const available = free.length;
  const drop = useDrop('roster', (p) => (p.kind === 'citizen' && p.from === 'watch' ? { type: 'removeWatcher', citizenId: p.citizenId } : null));
  const cls = drop.canDrop ? (drop.isOver ? 'drop-over' : 'drop-ok') : '';
  return (
    <section aria-label={t('citizens')} {...drop.props} className={cls}>
      <button type="button" className="drawer-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden>{open ? '▾' : '▸'}</span>
        <Icon name="small_human" />{t('citizens')} ({available})
        {drop.canDrop && <span className="muted" style={{ marginLeft: 'auto' }}>{t('dropToRemove')}</span>}
      </button>
      {open && (
        <div className="roster">
          {free.length === 0 && <span className="muted">{t('rosterEmpty')}</span>}
          {free.map((c) => <RosterToken key={c.id} plan={plan} c={c} onEdit={() => onEditCitizen(c.id)} />)}
          <button type="button" className="gw-btn small" onClick={() => onEditCitizen(null)}><Icon name="small_more" />{t('addCitizen')}</button>
        </div>
      )}
    </section>
  );
}

function RosterToken({ plan, c, onEdit }: { plan: Plan; c: Citizen; onEdit: () => void }) {
  const { t, lang } = useI18n();
  const { dispatch } = useDnd();
  const calc = computeWatcher(c, {}, plan.town);
  const drag = useDrag({ kind: 'citizen', citizenId: c.id, from: 'roster' });
  const drop = useDrop(`token:${c.id}`, (p) => statusDrop(p, c));
  const full = plan.watch.length >= computeWatch(plan).cap;
  return (
    <span {...drop.props} className={drop.isOver ? 'drop-over' : drop.canDrop ? 'drop-ok' : ''} style={{ display: 'inline-flex' }}>
      <span className={`token ${c.away ? 'away' : ''} ${drag.active ? 'is-dragged' : ''}`} {...drag.props} title={watchesLabel(t, c.pastWatches)}>
        <img className="icon" src={img.profession(c.profession)} alt="" />
        {c.name}
        {c.statuses.map((s) => (
          <img key={s} className="icon st" draggable={false} src={img.status(s)} alt={s} title={`${STATUSES.get(s)?.label[lang]} · ${t('rightClickRemove')}`}
            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); dispatch({ type: 'removeStatus', citizenId: c.id, status: s }); }} />
        ))}
        {c.away && <span className="muted">{t('away')}</span>}
        <span className="risk" style={{ color: riskColor(calc.death) }}>{fmtPct(lang, calc.death)}</span>
        {!full && (
          <button type="button" className="gw-x" aria-label={`${t('addToWatch')} : ${c.name}`} title={t('addToWatch')}
            onClick={(e) => { e.stopPropagation(); dispatch({ type: 'addWatcher', citizenId: c.id }); }}>＋</button>
        )}
        <button type="button" className="gw-x" aria-label={`${t('edit')} ${c.name}`} title={t('edit')} onClick={(e) => { e.stopPropagation(); onEdit(); }}>✎</button>
      </span>
    </span>
  );
}

/** A status dropped on a citizen: from the palette / survival block, or passed on from another citizen. */
function statusDrop(p: Payload, c: Citizen): Resolution {
  if (p.kind !== 'status') return null;
  if (p.from !== 'palette' && p.from.citizenId === c.id) return null;
  const why = statusRefusal(c.statuses, p.status, c.profession);
  if (why) return { refuse: why };
  return p.from === 'palette' ? { type: 'addStatus', citizenId: c.id, status: p.status } : transferStatus(p.from.citizenId, c.id, p.status);
}

// ---------- status palette ----------
function Palette() {
  const { t } = useI18n();
  const drop = useDrop('palette', (p) => (p.kind === 'status' && p.from !== 'palette' ? { type: 'removeStatus', citizenId: p.from.citizenId, status: p.status } : null));
  return (
    <div className={`palette ${drop.isOver ? 'drop-over' : drop.canDrop ? 'drop-ok' : ''}`} {...drop.props} title={t('statusHint')}>
      <span className="muted" style={{ fontWeight: 800, fontVariant: 'small-caps' }}>{t('statusPalette')}</span>
      {PALETTE.filter((s) => !SURVIVAL_STATUSES.includes(s) && s !== BATH).map((s) => <StatusChip key={s} id={s} payload={{ kind: 'status', status: s, from: 'palette' }} />)}
    </div>
  );
}

// ---------- watcher card ----------
function WatcherCard({ plan, citizen: c, watcher: w, totals, future, onDetails, onEdit, dispatch }: {
  plan: Plan; citizen: Citizen; watcher: Watcher; totals: WatchTotals; future: boolean; onDetails: (id: string) => void; onEdit: () => void; dispatch: (a: Action) => void;
}) {
  const { t, lang } = useI18n();
  const calc = totals.calcs.get(c.id) ?? computeWatcher(c, w.items, plan.town);
  // rucksack room left (base, Endurant, bags; profession items take none)
  const slots = carrySlots(c, w.items);
  const free = Math.max(0, slots - usedSlots(w.items));
  // the guardian's shield comes with the job: shown with the states, not with the equipment handed out
  const carried = sortCarried(w.items, plan);
  const passive = carried.filter(([it]) => !bankable(it.id));
  const equipment = carried.filter(([it]) => bankable(it.id));
  const drag = useDrag({ kind: 'citizen', citizenId: c.id, from: 'watch' });
  const drop = useDrop(`card:${c.id}`, (p): Resolution => {
    if (p.kind === 'status') return statusDrop(p, c);
    if (p.kind === 'citizen') {
      if (p.citizenId === c.id) return null;
      if (p.from === 'roster' && plan.watch.length >= totals.cap) return { refuse: 'refuse_full' };
      return { type: 'addWatcher', citizenId: p.citizenId, before: c.id };
    }
    if (p.kind === 'build') return null;
    if (p.from.kind === 'watcher' && p.from.citizenId === c.id) return null;
    const it = ITEMS.get(p.itemId);
    if (!it) return null;
    // a personal item (guardian's shield): its owner only, never handed from one watcher to another
    if (!bankable(p.itemId)) {
      if (p.from.kind === 'watcher') return { refuse: 'refuse_own' };
      const own = personalRefusal(c, w.items, p.itemId);
      if (own) return { refuse: own };
      const why = canCarry(w.items, it, c);
      return why ? { refuse: why } : { type: 'moveItem', itemId: p.itemId, from: p.from, to: { kind: 'watcher', citizenId: c.id } };
    }
    // from the day's stock, or (none left there) from what the bank can spare that day
    const spare = plan.view?.reserve[p.itemId] ?? 0;
    if (p.from.kind === 'bank' && (bankLeft(plan)[p.itemId] ?? 0) + spare <= 0) return { refuse: 'refuse_noSpare' };
    if (p.from.kind === 'city' && spare <= 0) return { refuse: 'refuse_noSpare' };
    const why = canCarry(w.items, it, c);
    // a heavy survival item: room is made (their heavy item goes to someone else, or the least useful one goes back)
    const room = why === 'refuse_heavy' && it.survival > 0 ? giveHeavy(plan, p.itemId, p.from, c.id) : null;
    if (room) return room;
    if (why) return { refuse: why };
    return { type: 'moveItem', itemId: p.itemId, from: p.from, to: { kind: 'watcher', citizenId: c.id } };
  });
  // preview of what the hovered drop would change on this card
  let badge: { text: string; no?: boolean } | null = null;
  if (drop.isOver && drop.res) {
    if ('refuse' in drop.res) badge = { text: t(drop.res.refuse), no: true };
    else if (drop.res.type === 'moveItem' || drop.res.type === 'addStatus' || drop.res.type === 'batch') {
      const next = reducer(plan, drop.res);
      const nc = next.citizens.find((x) => x.id === c.id)!;
      const nw = next.watch.find((x) => x.citizenId === c.id)!;
      const after = computeWatcher(nc, nw.items, next.town);
      const dd = after.def - calc.def, dm = Math.round((after.death - calc.death) * 100) / 100;
      badge = { text: `${fmtSigned(dd)} ${lang === 'fr' ? 'déf' : 'def'} · ${fmtSigned(dm)}${lang === 'fr' ? ' ' : ''}% ${t('death').toLowerCase()}` };
    }
  }
  return (
    <article className={`card ${drop.isOver ? 'drop-over' : drop.canDrop ? 'drop-ok' : ''} ${drag.active ? 'is-dragged' : ''}`} {...drop.props}>
      {badge && <div className={`preview-badge ${badge.no ? 'no' : ''}`}>{badge.text}</div>}
      <div className="card-head" {...drag.props} style={{ cursor: 'grab' }}>
        <img className="icon" src={img.profession(c.profession)} alt="" />
        <span className="nm" title={c.name}>{c.name}</span>
        <span className="muted">{watchesLabel(t, c.pastWatches)}</span>
        <button type="button" className="gw-x" aria-label={`${t('remove')} ${c.name}`} title={t('remove')} onClick={(e) => { e.stopPropagation(); dispatch({ type: 'removeWatcher', citizenId: c.id }); }}>✕</button>
      </div>
      <div className="stats">
        <span title={t('defense')}><Icon name="small_def" alt={t('defense')} />{calc.def}</span>
        <span title={t('death')} style={{ color: riskColor(calc.death) }}><Icon name="death" alt={t('death')} />{fmtPct(lang, calc.death)}</span>
        <span className="minor" title={`${t('wound')} / ${t('terror')}`}>{t('wound')} {fmtPct(lang, calc.wound)} · {t('terror')} {fmtPct(lang, calc.terror)}</span>
      </div>
      {c.statuses.length + passive.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
          {c.statuses.map((s) => (
            // later days: only what the plan can give (survival statuses, hooked, hangover, ghoul, the Bassin's bath) can be
            // taken away there
            future && !PLAN_STATUSES.includes(s) && s !== BATH
              ? <StatusChip key={s} id={s} />
              : <StatusChip key={s} id={s} payload={{ kind: 'status', status: s, from: { citizenId: c.id } }} onRemove={() => dispatch({ type: 'removeStatus', citizenId: c.id, status: s })} />
          ))}
          {passive.map(([it, n]) => <CardItem key={it.id} plan={plan} citizenId={c.id} itemId={it.id} count={n} />)}
        </div>
      )}
      <div className="items-box" aria-label={t('items')}>
        {equipment.length === 0 && <span className="empty">{t('noItems')}</span>}
        {equipment.map(([it, n]) => <CardItem key={it.id} plan={plan} citizenId={c.id} itemId={it.id} count={n} />)}
      </div>
      <div className="slots-left">
        {free === 0 ? t('refuse_slots') : t(free === 1 ? 'slotsFreeOne' : 'slotsFree', { n: free, total: slots })}
      </div>
      {calc.warnings.map((k) => (
        <div key={k} className="warn"><Icon name="small_warning" />{t(`warn_${k}` as Parameters<typeof t>[0])}</div>
      ))}
      <div className="card-actions">
        <button type="button" className="gw-link" onClick={(e) => { e.stopPropagation(); onEdit(); }}>{t('edit')}</button>
        <button type="button" className="gw-link" onClick={(e) => { e.stopPropagation(); onDetails(c.id); }}>{t('details')} →</button>
      </div>
    </article>
  );
}

function CardItem({ plan, citizenId, itemId, count }: { plan: Plan; citizenId: string; itemId: string; count: number }) {
  const { t, L } = useI18n();
  const it = ITEMS.get(itemId)!;
  const { dispatch } = useDnd();
  const drag = useDrag({ kind: 'item', itemId, from: { kind: 'watcher', citizenId } });
  const d = itemDefense(it, plan.town);
  const fate = itemOutcome(it, plan.town);
  // the guardian's shield, among the states: named, with a cross, like them
  const passive = !bankable(itemId);
  const remove = () => dispatch({ type: 'moveItem', itemId, from: { kind: 'watcher', citizenId }, to: { kind: 'bank' } });
  return (
    <span
      className={`it ${it.heavy ? 'heavy' : ''} ${passive ? 'passive' : ''} ${drag.active ? 'is-dragged' : ''}`} {...drag.props}
      title={`${L(it.label)}${it.heavy ? ` · ${t('heavyOne')}` : ''} · ${t(`fate_${fate === 'kept' ? 'intact' : fate}`)} · ${t('rightClickRemove')}`}
      // right click: one back to the bank
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); remove(); }}
    >
      <img className="icon" src={img.item(it)} alt="" />
      {passive && <span>{L(it.label)}</span>}
      {count > 1 && <span>×{count}</span>}
      {d !== 0 && <span>{fmtSigned(d * count)}</span>}
      {it.survival !== 0 && <span style={{ color: 'var(--ok)' }}>{fmtSigned(-(it.stack ? it.survival * count : it.survival))}%</span>}
      {fate !== 'kept' && fate !== 'inactive' && (
        <span className={`fate ${fate}`} title={fate === 'worn' && it.reload?.emptyLabel ? t('fate_wornInto', { item: L(it.reload.emptyLabel) }) : undefined}>
          {fate === 'emptied' && it.reload?.uses && <img className="icon" src={img.item(RESOURCES.get(it.reload.uses)!)} alt="" style={{ width: 12, height: 12, verticalAlign: -2 }} />}
          {t(`fate_${fate}`)}
          {/* worn: and what it becomes (a burnt-out torch…) */}
          {fate === 'worn' && <WornInto it={it} />}
        </span>
      )}
      {passive && (
        <button type="button" className="gw-x" aria-label={`${t('remove')} ${L(it.label)}`} onClick={(e) => { e.stopPropagation(); remove(); }}>✕</button>
      )}
    </span>
  );
}

function EmptySlot({ plan }: { plan: Plan }) {
  const { t } = useI18n();
  const full = plan.watch.length >= computeWatch(plan).cap;
  const drop = useDrop('slot', (p) => {
    if (p.kind !== 'citizen' || p.from !== 'roster') return null;
    return full ? { refuse: 'refuse_full' } : { type: 'addWatcher', citizenId: p.citizenId };
  });
  return (
    <div className={`slot ${drop.isOver ? (drop.canDrop ? 'drop-over' : 'drop-no') : drop.canDrop ? 'drop-ok' : ''}`} {...drop.props}>
      {full ? t('watchFull') : t('dropCitizen')}
    </div>
  );
}
