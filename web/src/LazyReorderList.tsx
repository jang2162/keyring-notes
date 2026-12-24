import { Fragment, useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { attemptCloseTopModal } from "./Modal";

/**
 * `ReorderList` 를 첫 화면 번들에서 떼어 설정 창이 뜰 때 불러온다. react-aria 의 끌기 코드와 30여 개 언어의 안내문이 딸려 와
 * 첫 화면의 JS 가 약 130KB(압축 전) 는다. 모듈별 크기는 `vite build --sourcemap` 의 소스맵으로 잰다.
 */
type Loaded = typeof import("./reorderList").ReorderList;
let loaded: Loaded | null = null;
let loading: Promise<Loaded> | null = null;

export const loadReorderList = () =>
  (loading ??= import("./reorderList").then(
    (m) => (loaded = m.ReorderList),
    (e) => {
      loading = null;
      throw e;
    },
  ));

/** 이만큼 기다려도 안 오면 옮기는 단추로 보인다 */
const PATIENCE = 1000;

/**
 * 부품의 줄은 Tab 말고는 안에서 난 키를 밖으로 내보내지 않아 Esc 가 창에 닿지 않는다. 여기서 받아 창의 닫기 길로 넘긴다.
 * 키보드로 끄는 중의 Esc(끌기 취소)는 react-aria 가 document 에서 먼저 가져가 여기 오지 않는다. 누르고 있는 Esc 는 앞의 창을
 * 닫던 것이라 넘기지 않는다
 */
const passEscape = (e: KeyboardEvent) => {
  if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
  e.preventDefault();
  e.stopPropagation();
  if (!e.repeat) void attemptCloseTopModal();
};

type Props = {
  label: string;
  items: string[];
  onReorder: (items: string[]) => void;
  /** `draggable` 이 거짓이면 끌 손잡이가 없으니 줄이 옮기는 단추를 직접 그린다 */
  children: (item: string, draggable: boolean) => ReactNode;
};

export function LazyReorderList({ label, items, onReorder, children }: Props) {
  const [state, setState] = useState<"loading" | "ready" | "failed">(loaded ? "ready" : "loading");
  useEffect(() => {
    if (loaded) return;
    let on = true;
    // 단추를 보인 뒤에 늦게 오면 다음에 열 때 쓴다. 쓰고 있는 목록을 바꾸면 포커스를 잃는다
    const settle = (to: "ready" | "failed") => on && setState((now) => (now === "loading" ? to : now));
    const timer = setTimeout(() => settle("failed"), PATIENCE);
    loadReorderList().then(
      () => settle("ready"),
      () => settle("failed"),
    );
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, []);
  if (state === "ready" && loaded) {
    const ReorderList = loaded;
    return (
      <div onKeyDownCapture={passEscape}>
        <ReorderList label={label} items={items} getKey={(x) => x} getText={(x) => x} onReorder={onReorder}>
          {(x) => children(x, true)}
        </ReorderList>
      </div>
    );
  }
  // 불러오는 동안은 자리만 잡는다. 누를 수 있게 두면 목록이 바뀔 때 포커스를 잃는다
  return (
    <div role="group" aria-label={label} style={state === "loading" ? { visibility: "hidden" } : undefined}>
      {items.map((x) => (
        <Fragment key={x}>{children(x, false)}</Fragment>
      ))}
    </div>
  );
}
