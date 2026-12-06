// Long press = right click on touch screens. Every "right click" action of the app (one less weapon drawn, remove an
// item or a status, end a locked pick...) is an onContextMenu handler: a finger held still on an element sends it a
// contextmenu event. Android already does so natively, iOS never does: both go through here so the press behaves the
// same, and the tap that ends it is not also taken as a click.
const HOLD_MS = 450;
const SLOP_PX = 10;

/** No mouse or pen at all: native HTML5 drag is left out there (a long press must not start a drag). */
export const touchOnly = typeof matchMedia === 'function' && !matchMedia('(any-pointer: fine)').matches;

export function installLongPress() {
  let press: { id: number; x: number; y: number; target: Element; timer: number } | null = null;
  // the press was taken as a right click: the click that follows its release is dropped
  let used = false;
  const stop = () => { if (press) { clearTimeout(press.timer); press = null; } };

  window.addEventListener('pointerdown', (e) => {
    used = false;
    stop();
    if (e.pointerType !== 'touch' || !e.isPrimary || !(e.target instanceof Element)) return;
    const target = e.target;
    const { clientX, clientY, screenX, screenY } = e;
    const timer = window.setTimeout(() => {
      press = null;
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, button: 2, buttons: 0, clientX, clientY, screenX, screenY });
      // only a press something answered to (its handler prevents the default) counts: elsewhere the browser keeps its own
      if (!target.dispatchEvent(ev)) { used = true; navigator.vibrate?.(15); }
    }, HOLD_MS);
    press = { id: e.pointerId, x: clientX, y: clientY, target, timer };
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP_PX) stop();
  }, true);
  window.addEventListener('pointerup', stop, true);
  window.addEventListener('pointercancel', stop, true);

  window.addEventListener('contextmenu', (e) => {
    if (!e.isTrusted) return;
    // the browser's own long press menu (Android): after ours it must not act a second time or open its menu
    if (used) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    // ...and before ours, it is the one: ours is called off
    if (press) { stop(); setTimeout(() => { if (e.defaultPrevented) used = true; }, 0); }
  }, true);
  window.addEventListener('click', (e) => {
    if (!used) return;
    used = false;
    e.preventDefault(); e.stopPropagation();
  }, true);
}
