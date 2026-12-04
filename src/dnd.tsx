// Drag and drop (HTML5) with a click-to-pick fallback for touch screens and keyboards:
// click/Enter on a draggable picks it, then click/Enter on a target drops it. Escape cancels.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Action, Where } from './state';
import type { Key } from './i18n';

export type Payload =
  | { kind: 'citizen'; citizenId: string; from: 'roster' | 'watch' }
  | { kind: 'item'; itemId: string; from: Where; day?: number }
  | { kind: 'status'; status: string; from: 'palette' | { citizenId: string }; day?: number }
  /** a building planned on a day of the watch plan */
  | { kind: 'build'; key: string; day: number };

export type Resolution = Action | { refuse: Key } | null;
type Resolver = (p: Payload) => Resolution;

interface Over { target: string; res: Resolution }

interface Ctx {
  payload: Payload | null;
  picked: boolean;
  over: Over | null;
  start: (p: Payload, picked: boolean) => void;
  end: () => void;
  setOver: (o: Over | null) => void;
  dispatch: (a: Action) => void;
}

const DndContext = createContext<Ctx | null>(null);

export function DndProvider({ dispatch, children }: { dispatch: (a: Action) => void; children: ReactNode }) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [picked, setPicked] = useState(false);
  const [over, setOver] = useState<Over | null>(null);
  const start = useCallback((p: Payload, pick: boolean) => { setPayload(p); setPicked(pick); setOver(null); }, []);
  const end = useCallback(() => { setPayload(null); setPicked(false); setOver(null); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') end(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [end]);
  const value = useMemo(() => ({ payload, picked, over, start, end, setOver, dispatch }), [payload, picked, over, start, end, dispatch]);
  return <DndContext.Provider value={value}>{children}</DndContext.Provider>;
}

export const useDnd = () => {
  const c = useContext(DndContext);
  if (!c) throw new Error('DndProvider missing');
  return c;
};

const samePayload = (a: Payload | null, b: Payload) => !!a && JSON.stringify(a) === JSON.stringify(b);

/** Props to spread on a draggable element. */
export function useDrag(p: Payload, enabled = true) {
  const { payload, picked, start, end } = useDnd();
  const active = samePayload(payload, p);
  return {
    active,
    props: enabled ? {
      draggable: true,
      tabIndex: 0,
      'aria-pressed': active && picked,
      onDragStart: (e: React.DragEvent) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', JSON.stringify(p));
        // changing the DOM synchronously in dragstart cancels the drag in Chrome
        setTimeout(() => start(p, false), 0);
      },
      onDragEnd: () => end(),
      onClick: (e: React.MouseEvent) => {
        e.stopPropagation();
        if (active && picked) end(); else start(p, true);
      },
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault(); e.stopPropagation();
          if (active && picked) end(); else start(p, true);
        }
      },
    } : { draggable: false },
  };
}

/** Props to spread on a drop target. `resolve` says what dropping the current payload would do. */
export function useDrop(id: string, resolve: Resolver) {
  const { payload, picked, over, setOver, dispatch, end } = useDnd();
  const res = payload ? resolve(payload) : null;
  const isOver = over?.target === id;
  const accept = !!res && !('refuse' in res);
  const drop = () => {
    if (res && !('refuse' in res)) dispatch(res);
    end();
  };
  return {
    isOver,
    res,
    canDrop: accept,
    props: {
      onDragOver: (e: React.DragEvent) => {
        if (!payload || !res) return;
        e.stopPropagation();
        if (accept) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
        if (!isOver) setOver({ target: id, res });
      },
      onDragLeave: (e: React.DragEvent) => {
        if (isOver && !(e.currentTarget as Node).contains(e.relatedTarget as Node)) setOver(null);
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault(); e.stopPropagation();
        drop();
      },
      onClick: picked && res ? (e: React.MouseEvent) => { e.stopPropagation(); drop(); } : undefined,
      onMouseEnter: picked && res ? () => setOver({ target: id, res }) : undefined,
      onMouseLeave: picked && isOver ? () => setOver(null) : undefined,
    },
  };
}
