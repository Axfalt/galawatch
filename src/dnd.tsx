// Drag and drop (HTML5) with a click-to-pick fallback for touch screens and keyboards:
// click/Enter on a draggable picks it, then click/Enter on a target drops it. Escape cancels.
// Double click on a bank item or a palette status locks it: every click on a target then gives one more, until a right
// click (or Escape) ends it. On touch screens a long press is the right click (see touch.ts).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Action, Where } from './state';
import type { Key } from './i18n';
import { touchOnly } from './touch';

export type Payload =
  | { kind: 'citizen'; citizenId: string; from: 'roster' | 'watch' }
  | { kind: 'item'; itemId: string; from: Where; day?: number }
  | { kind: 'status'; status: string; from: 'palette' | { citizenId: string }; day?: number }
  /** a building planned on a day of the watch plan */
  | { kind: 'build'; key: string; day: number };

export type Resolution = Action | { refuse: Key } | null;
type Resolver = (p: Payload) => Resolution;

interface Over { target: string; res: Resolution }

/** Payloads that can be locked for giving out again and again: they come from a stock, not from a citizen. */
export const lockable = (p: Payload) => (p.kind === 'item' && (p.from.kind === 'bank' || p.from.kind === 'city')) || (p.kind === 'status' && p.from === 'palette');

interface Ctx {
  payload: Payload | null;
  picked: boolean;
  /** picked and locked: a drop keeps it picked */
  locked: boolean;
  over: Over | null;
  start: (p: Payload, picked: boolean, locked?: boolean) => void;
  end: () => void;
  setOver: (o: Over | null) => void;
  dispatch: (a: Action) => void;
}

const DndContext = createContext<Ctx | null>(null);

export function DndProvider({ dispatch, children }: { dispatch: (a: Action) => void; children: ReactNode }) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [picked, setPicked] = useState(false);
  const [locked, setLocked] = useState(false);
  const [over, setOver] = useState<Over | null>(null);
  const start = useCallback((p: Payload, pick: boolean, lock = false) => { setPayload(p); setPicked(pick); setLocked(pick && lock); setOver(null); }, []);
  const end = useCallback(() => { setPayload(null); setPicked(false); setLocked(false); setOver(null); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') end(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [end]);
  useEffect(() => {
    if (!locked) return;
    // locked: a right click anywhere only ends the mode (before the element's own right click, e.g. removing an item)
    const onMenu = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); end(); };
    window.addEventListener('contextmenu', onMenu, true);
    return () => window.removeEventListener('contextmenu', onMenu, true);
  }, [locked, end]);
  const value = useMemo(() => ({ payload, picked, locked, over, start, end, setOver, dispatch }), [payload, picked, locked, over, start, end, dispatch]);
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
  const { payload, picked, locked, start, end } = useDnd();
  const active = samePayload(payload, p);
  return {
    active,
    props: enabled ? {
      // touch only: picked by a tap instead, the long press being the right click
      draggable: !touchOnly,
      tabIndex: 0,
      'aria-pressed': active && picked,
      'data-locked': active && locked ? '' : undefined,
      onDragStart: touchOnly ? undefined : (e: React.DragEvent) => {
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
      // the two clicks before it picked then dropped it: lock it
      onDoubleClick: lockable(p) ? (e: React.MouseEvent) => { e.stopPropagation(); start(p, true, true); } : undefined,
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
  const { payload, picked, locked, over, setOver, dispatch, end } = useDnd();
  const res = payload ? resolve(payload) : null;
  const isOver = over?.target === id;
  const accept = !!res && !('refuse' in res);
  const drop = (click: boolean) => {
    if (res && !('refuse' in res)) dispatch(res);
    // locked: stays picked for the next target (the hover preview is redone on the next mouse move)
    if (click && locked) setOver(null); else end();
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
        drop(false);
      },
      onClick: picked && res ? (e: React.MouseEvent) => { e.stopPropagation(); drop(true); } : undefined,
      onMouseEnter: picked && res ? () => setOver({ target: id, res }) : undefined,
      onMouseMove: locked && res && !isOver ? () => setOver({ target: id, res }) : undefined,
      onMouseLeave: picked && isOver ? () => setOver(null) : undefined,
    },
  };
}
