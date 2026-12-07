import { useEffect, useState, type ReactNode } from 'react';
import { ITEMS, STATUSES, img, type ItemProto } from '../data/game';
import { useI18n } from '../i18n';
import { useDrag, type Payload } from '../dnd';

/** Where a blocked-input popup shows: at the mouse, or under an element (keyboard input). */
type At = { clientX: number; clientY: number } | Element;
const BLOCKED_EVENT = 'gw-blocked';

/** Tells, in a small popup next to the mouse, why an input did nothing (shown by BlockedPopup). */
export function showBlocked(text: string, at: At) {
  let x: number, y: number;
  if (at instanceof Element) { const r = at.getBoundingClientRect(); x = r.left + r.width / 2; y = r.bottom; } else { x = at.clientX; y = at.clientY; }
  window.dispatchEvent(new CustomEvent(BLOCKED_EVENT, { detail: { text, x, y } }));
}

/** The popup of showBlocked: one at a time (a new one replaces it), gone after a moment. */
export function BlockedPopup() {
  const [msg, setMsg] = useState<{ text: string; x: number; y: number; n: number } | null>(null);
  useEffect(() => {
    const onBlocked = (e: Event) => setMsg((m) => ({ ...(e as CustomEvent).detail, n: (m?.n ?? 0) + 1 }));
    window.addEventListener(BLOCKED_EVENT, onBlocked);
    return () => window.removeEventListener(BLOCKED_EVENT, onBlocked);
  }, []);
  useEffect(() => {
    if (!msg) return;
    const id = setTimeout(() => setMsg(null), 2200);
    return () => clearTimeout(id);
  }, [msg]);
  if (!msg) return null;
  // kept on screen: flipped to the left of the mouse near the right edge, above it near the bottom
  const left = msg.x > window.innerWidth - 280, up = msg.y > window.innerHeight - 60;
  return (
    <div
      key={msg.n} className="blocked-pop" role="alert"
      style={{ left: msg.x + (left ? -12 : 12), top: msg.y + (up ? -12 : 14), transform: `translate(${left ? '-100%' : '0'}, ${up ? '-100%' : '0'})` }}
    >
      {msg.text}
    </div>
  );
}

export const riskColor = (d: number) => (d <= 10 ? 'var(--ok)' : d <= 20 ? 'var(--warn)' : d <= 35 ? 'var(--risk)' : 'var(--bad)');
export const riskBg = (d: number) => (d <= 10 ? '#2f5d52' : d <= 20 ? '#7a5a12' : d <= 35 ? '#8a3f12' : '#820000');

export function Icon({ name, alt = '' }: { name: string; alt?: string }) {
  return <img className="icon" src={img.icon(name)} alt={alt} title={alt || undefined} />;
}

export function ItemIcon({ id }: { id: string }) {
  const { L } = useI18n();
  const it = ITEMS.get(id);
  if (!it) return null;
  return <img className="icon" src={img.item(it)} alt="" title={L(it.label)} />;
}

/** Status chip; draggable from the palette (adds) or from a citizen (drag out to remove). */
export function StatusChip({ id, payload, onRemove }: { id: string; payload?: Payload; onRemove?: () => void }) {
  const { L, t, lang } = useI18n();
  const st = STATUSES.get(id);
  const drag = useDrag(payload ?? { kind: 'status', status: id, from: 'palette' }, !!payload);
  if (!st) return null;
  const tone = st.death < 0 || (st.def > 0 && st.death <= 0) ? 'good' : st.death > 0 || st.def < 0 ? 'bad' : '';
  const fx = [st.def ? `${st.def > 0 ? '+' : ''}${st.def} ${lang === 'fr' ? 'déf' : 'def'}` : '', st.death ? `${st.death > 0 ? '+' : ''}${st.death} %` : ''].filter(Boolean).join(' · ');
  return (
    <span
      className={`chip ${tone} ${drag.active ? 'is-dragged' : ''}`}
      title={`${L(st.label)}${fx ? ` (${fx})` : ''}${onRemove ? ` · ${t('rightClickRemove')}` : ''}`}
      {...drag.props}
      onContextMenu={onRemove ? (e) => { e.preventDefault(); e.stopPropagation(); onRemove(); } : undefined}
    >
      <img className="icon" src={img.status(id)} alt="" />
      {L(st.label)}
      {onRemove && (
        <button type="button" className="gw-x" aria-label={`${t('remove')} ${L(st.label)}`} onClick={(e) => { e.stopPropagation(); onRemove(); }}>✕</button>
      )}
    </span>
  );
}

export function Modal({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n();
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true">
        <h2 className="gw-h">{title}<button type="button" className="gw-x" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label={t('close')}>✕</button></h2>
        {children}
      </div>
    </div>
  );
}

/** What a worn item becomes (a burnt-out torch…), as its icon; the name in the tooltip. */
export function WornInto({ it }: { it: ItemProto }) {
  const { L } = useI18n();
  const r = it.reload;
  if (!r?.emptyIcon) return null;
  const name = r.emptyLabel ? L(r.emptyLabel) : '';
  return <> → <img className="icon worn-into" src={img.item({ icon: r.emptyIcon })} alt={name} title={name} /></>;
}
