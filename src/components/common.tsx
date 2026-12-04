import { useEffect, type ReactNode } from 'react';
import { ITEMS, STATUSES, img } from '../data/game';
import { useI18n } from '../i18n';
import { useDrag, type Payload } from '../dnd';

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
