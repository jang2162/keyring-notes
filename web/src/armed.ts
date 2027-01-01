import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";

/** 저절로 나온 물음을 읽을 시간 */
export const ARM_MS = 1000;

/**
 * 저절로 나온 물음의 버튼을 잠깐 잠근다. 앞의 것을 누르던 손이 못 본 것까지 승인하지 않게 한다.
 * 잠긴 동안 누르면 다시 센다. 잠긴 동안 누르기 시작한 것은 풀린 뒤에 떼도 누른 것이 아니다.
 * key: 무엇을 묻는지. 바뀌면 새로 잠근다. null 이면 아직 물을 것이 없다
 */
export function useArmed(key: string | null, run: () => void) {
  const [ready, setReady] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const early = useRef(false);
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
  const armed = key !== null && ready === key;
  const down = () => {
    early.current = !armed;
    if (!armed) lock();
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
