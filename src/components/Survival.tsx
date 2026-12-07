import { GAME, ITEMS, RESOURCES, img } from '../data/game';
import { useI18n, type Key } from '../i18n';
import { BATH, STATE_STATUSES, SURVIVAL_STATUSES, bankLeft, bankable, carriedOf, dayStates, seasonDays } from '../engine/rules';
import type { ResourceProto } from '../data/game';
import type { Plan } from '../engine/types';
import type { Action } from '../state';
import { useDrag, useDrop, type Resolution } from '../dnd';
import { Icon, StatusChip } from './common';

/** Wraps a change on a given day (tonight's actions are played directly by the reducer). */
export const onDay = (day: number, action: Action): Action => ({ type: 'onDay', day, action });

/**
 * Everything that lowers the death chance on the watch: survival statuses, and the bank's items that do. Shared by
 * the watch tab and the watch plan: both read and write the same data (tonight's citizens and watch, later days'
 * dayStatus / dayWatch). Drag one onto a watcher (card or plan cell) to give it; drag it back here to take it away.
 *
 * `day` is the day of the watch shown (watch tab); in the plan each dragged icon carries its own day.
 * `left`: show what the bank has left once the watch is equipped, rather than what it holds.
 * The Bassin's bath (good smell) comes after the survival statuses: to give it back to someone it was taken from.
 * `states`: also the states the plan can give from a day on (hooked, hangover, ghoul), resting or not.
 * The stock behind a status (alcohol for Ivre, steaks for the dog) is shown as what is left once used up: by that
 * day's watch (watch tab), or by every planned watch up to the plan's last day.
 */
export function SurvivalBlock({ plan, day, left, hint, states }: { plan: Plan; day?: number; left?: boolean; hint?: Key; states?: boolean }) {
  const { t, L, lang } = useI18n();
  const drop = useDrop('survival', (p): Resolution => {
    if (p.kind === 'citizen' || p.kind === 'build') return null;
    const d = p.day ?? day;
    if (d === undefined) return null;
    if (p.kind === 'status' && p.from !== 'palette') return onDay(d, { type: 'removeStatus', citizenId: p.from.citizenId, status: p.status });
    if (p.kind === 'item' && p.from.kind === 'watcher') return onDay(d, { type: 'moveItem', itemId: p.itemId, from: p.from, to: { kind: 'bank' } });
    return null;
  });
  // the day's stock left; an item it lacks can still come from what the bank spares that day
  const spare = left ? plan.view?.reserve ?? {} : {};
  const items = GAME.items.filter((it) => it.survival > 0).sort((a, b) => b.survival - a.survival || L(a.label).localeCompare(L(b.label)));
  // stock behind a status: alcohol for Ivre, steaks for the doped guard dog
  const stockOf = (s: string) => [...RESOURCES.values()].find((r) => r.kind === 'boost' && r.status === s);
  // what the watches use up: the day shown (its stock is the one at the start of that day), or tonight to the plan's end
  const nights = day !== undefined ? dayStates(plan, day).slice(-1) : dayStates(plan, Math.max(...seasonDays(plan)));
  const spent = (id: string) => nights.reduce((n, s) => n + (s.used[id] ?? 0), 0);
  // a reloadable weapon (taser) given to a watcher counts as gone, like a single-use one, loaded again or not
  const carried = nights.map((s) => carriedOf(s.watch, plan.citizens));
  const given = (id: string) => carried.reduce((n, c) => n + (c[id] ?? 0), 0);
  // items: what the bank has left once the day's watch is equipped, or (plan) once the planned watches have used up
  // their single-use items (coffee, car door…) and taken its reloadable ones
  const counts = left ? bankLeft(plan) : Object.fromEntries(Object.entries(plan.bank).map(([id, n]) =>
    [id, Math.max(0, n - (ITEMS.get(id)?.reload?.uses ? given(id) : spent(id)))]));
  const stockLeft = (r: ResourceProto) => {
    const stock = plan.stock?.[r.id] ?? 0;
    const left = stock - spent(r.id);
    return (
      <small className={`surv-stock ${left < 0 ? 'short' : ''}`} title={t('stockLeft', { name: L(r.label), left, stock })}>
        <img src={img.item(r)} alt={L(r.label)} />×{left}
      </small>
    );
  };
  return (
    <div className={`survival ${drop.isOver ? 'drop-over' : drop.canDrop ? 'drop-ok' : ''}`} {...drop.props}>
      <div className="survival-h">
        <Icon name="small_human" />{t('survivalTitle')}
        {hint && <span className="note">{t(hint)}</span>}
      </div>
      <div className="survival-list">
        {[...SURVIVAL_STATUSES, BATH].map((s) => {
          const r = stockOf(s);
          return (
            <span key={s} className="surv-st">
              <StatusChip id={s} payload={{ kind: 'status', status: s, from: 'palette' }} />
              {r && stockLeft(r)}
            </span>
          );
        })}
        {states && STATE_STATUSES.map((s) => (
          <span key={s} className="surv-st state"><StatusChip id={s} payload={{ kind: 'status', status: s, from: 'palette' }} /></span>
        ))}
        {items.map((it) => (
          <SurvivalItem key={it.id} id={it.id} n={counts[it.id] ?? 0} spare={spare[it.id] ?? 0} own={!bankable(it.id)}
            can={!left && (plan.bank[it.id] ?? 0) > 0}
            label={`${L(it.label)} (${lang === 'fr' ? '−' : '-'}${it.survival}${lang === 'fr' ? ' ' : ''}%)${!bankable(it.id) ? ` · ${t('ownItemHint')}` : spare[it.id] ? ` · ${t('spareN', { n: spare[it.id] })}` : ''}`} />
        ))}
      </div>
    </div>
  );
}

/** `can`: draggable even with none left (the plan: the day it is dropped on checks its own stock). */
function SurvivalItem({ id, n, spare = 0, own, can, label }: { id: string; n: number; spare?: number; own?: boolean; can?: boolean; label: string }) {
  const it = ITEMS.get(id)!;
  // a personal item (guardian's shield) is not counted in the bank: it can always be given back to its owner
  const drag = useDrag({ kind: 'item', itemId: id, from: { kind: 'bank' } }, own || can || n + spare > 0);
  return (
    <span className={`surv-it ${own || n > 0 ? '' : spare > 0 ? 'spare' : 'none'} ${drag.active ? 'is-dragged' : ''}`} title={label} {...drag.props}>
      <img src={img.item(it)} alt={label} />{!own && <small>×{n}{spare > 0 && <i>+{spare}</i>}</small>}
    </span>
  );
}
