import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";

/** 저절로 나온 물음을 읽을 시간 */
export const ARM_MS = 1000;
/** 뗀 뒤 클릭이 올 때까지. 터치에서는 조금 늦게 온다 */
const CLICK_WAIT = 400;

/**
 * 저절로 나온 물음의 버튼을 잠깐 잠근다. 앞의 것을 누르던 손이 못 본 것까지 승인하지 않게 한다.
 * 잠긴 동안 누르면 다시 센다. 잠긴 동안 누르기 시작한 것은 풀린 뒤에 떼도 누른 것이 아니다.
 * key: 무엇을 묻는지. 바뀌면 새로 잠근다. null 이면 아직 물을 것이 없다
 */
export function useArmed(key: string | null, run: () => void) {
  const [ready, setReady] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const early = useRef(false);
  const forget = useRef<(() => void) | null>(null);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const lock = useCallback(() => {
    stop();
    setReady(null);
    if (key !== null) timer.current = setTimeout(() => setReady(key), ARM_MS);
  }, [key]);
  useEffect(() => {
    lock();
    return stop;
  }, [lock]);
  useEffect(() => () => forget.current?.(), []);
  const armed = key !== null && ready === key;
  const down = () => {
    forget.current?.();
    early.current = !armed;
    if (armed) return;
    lock();
    // 밖에서 떼면 클릭이 오지 않는다. 그대로 두면 낭독기처럼 누름 없이 온 다음 클릭이 헛된다
    let wait: ReturnType<typeof setTimeout> | undefined;
    const ends = ["pointerup", "pointercancel", "keyup"] as const;
    const end = () => {
      for (const e of ends) window.removeEventListener(e, end, true);
      wait = setTimeout(() => (early.current = false), CLICK_WAIT);
    };
    for (const e of ends) window.addEventListener(e, end, true);
    forget.current = () => {
      for (const e of ends) window.removeEventListener(e, end, true);
      clearTimeout(wait);
    };
  };
  return {
    armed,
    /** 버튼을 감싼 것에 준다 */
    guard: {
      onPointerDownCapture: down,
      onKeyDownCapture: (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") down();
      },
    },
    onClick: () => {
      const wasEarly = early.current;
      early.current = false;
      if (armed && !wasEarly) run();
      else lock();
    },
  };
}
