const HOLD_MS = 500;
const MOVE = 10;
/** 우리가 메뉴를 연 뒤 이 안에 온 브라우저의 것은 같은 누름이다 */
const SAME_PRESS_MS = 1000;

/**
 * 손가락으로 길게 누르면 우클릭과 같은 `contextmenu` 를 보낸다. 안드로이드는 브라우저가 스스로 보내지만 iOS 는 보내지 않는다.
 * 메뉴를 여는 쪽은 `contextmenu` 하나만 들으면 된다
 */
export function listenLongPress(wants: (target: EventTarget | null) => boolean): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start = { x: 0, y: 0 };
  /** 우리가 연 때. 손을 떼면 오는 click 을 막는다 */
  let opened = 0;
  let sending = false;
  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const down = (e: TouchEvent) => {
    cancel();
    opened = 0;
    const { target } = e;
    if (e.touches.length !== 1 || !target || !wants(target)) return;
    start = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
    timer = setTimeout(() => {
      timer = null;
      opened = Date.now();
      sending = true;
      target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y, button: 2 }));
      sending = false;
    }, HOLD_MS);
  };
  const move = (e: TouchEvent) => {
    const p = e.touches[0];
    if (!p || e.touches.length > 1 || Math.hypot(p.clientX - start.x, p.clientY - start.y) > MOVE) cancel();
  };
  const up = (e: TouchEvent) => {
    cancel();
    if (opened && e.cancelable) e.preventDefault();
  };
  const native = (e: MouseEvent) => {
    if (sending) return;
    cancel();
    if (Date.now() - opened < SAME_PRESS_MS) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  document.addEventListener("touchstart", down, { passive: true });
  document.addEventListener("touchmove", move, { passive: true });
  document.addEventListener("touchend", up, { passive: false });
  document.addEventListener("touchcancel", cancel);
  document.addEventListener("contextmenu", native, true);
  return () => {
    cancel();
    document.removeEventListener("touchstart", down);
    document.removeEventListener("touchmove", move);
    document.removeEventListener("touchend", up);
    document.removeEventListener("touchcancel", cancel);
    document.removeEventListener("contextmenu", native, true);
  };
}
