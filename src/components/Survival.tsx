import { GAME, ITEMS, RESOURCES, img } from '../data/game';
import { useI18n, type Key } from '../i18n';
import { BATH, STATE_STATUSES, SURVIVAL_STATUSES, bankLeft, bankable } from '../engine/rules';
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
 * `states`: also the states the plan can give from a day on (hooked, hangover, ghoul), resting or not, and the Bassin's
 * bath when the town has (or plans) the pool, to give it back to someone it was taken from.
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
  const counts = left ? bankLeft(plan) : plan.bank;
  // the day's stock left; an item it lacks can still come from what the bank spares that day
  const spare = left ? plan.view?.reserve ?? {} : {};
  const items = GAME.items.filter((it) => it.survival > 0).sort((a, b) => b.survival - a.survival || L(a.label).localeCompare(L(b.label)));
  // stock behind a status: alcohol for Ivre, steaks for the doped guard dog
  const stockOf = (s: string) => [...RESOURCES.values()].find((r) => r.kind === 'boost' && r.status === s);
  return (
    <div className={`survival ${drop.isOver ? 'drop-over' : drop.canDrop ? 'drop-ok' : ''}`} {...drop.props}>
      <div className="survival-h">
        <Icon name="small_human" />{t('survivalTitle')}
        {hint && <span className="note">{t(hint)}</span>}
      </div>
      <div className="survival-list">
        {SURVIVAL_STATUSES.map((s) => {
          const r = stockOf(s);
          return (
            <span key={s} className="surv-st">
              <StatusChip id={s} payload={{ kind: 'status', status: s, from: 'palette' }} />
              {r && (
                <small className="surv-stock" title={L(r.label)}>
                  <img src={img.item(r)} alt={L(r.label)} />×{plan.stock?.[r.id] ?? 0}
                </small>
              )}
            </span>
          );
        })}
        {states && [...STATE_STATUSES, ...(plan.town.pool || plan.builds?.pool !== undefined ? [BATH] : [])].map((s) => (
          <span key={s} className="surv-st state"><StatusChip id={s} payload={{ kind: 'status', status: s, from: 'palette' }} /></span>
        ))}
        {items.map((it) => (
          <SurvivalItem key={it.id} id={it.id} n={counts[it.id] ?? 0} spare={spare[it.id] ?? 0} own={!bankable(it.id)}
            label={`${L(it.label)} (${lang === 'fr' ? '−' : '-'}${it.survival}${lang === 'fr' ? ' ' : ''}%)${!bankable(it.id) ? ` · ${t('ownItemHint')}` : spare[it.id] ? ` · ${t('spareN', { n: spare[it.id] })}` : ''}`} />
        ))}
      </div>
    </div>
  );
}

function SurvivalItem({ id, n, spare = 0, own, label }: { id: string; n: number; spare?: number; own?: boolean; label: string }) {
  const it = ITEMS.get(id)!;
  // a personal item (guardian's shield) is not counted in the bank: it can always be given back to its owner
  const drag = useDrag({ kind: 'item', itemId: id, from: { kind: 'bank' } }, own || n + spare > 0);
  return (
    <span className={`surv-it ${own || n > 0 ? '' : spare > 0 ? 'spare' : 'none'} ${drag.active ? 'is-dragged' : ''}`} title={label} {...drag.props}>
      <img src={img.item(it)} alt={label} />{!own && <small>×{n}{spare > 0 && <i>+{spare}</i>}</small>}
    </span>
  );
}
