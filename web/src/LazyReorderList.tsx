import { Fragment, useEffect, useState, type ReactNode } from "react";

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
    loadReorderList().then(
      () => on && setState("ready"),
      () => on && setState("failed"),
    );
    return () => {
      on = false;
    };
  }, []);
  if (state === "ready" && loaded) {
    const ReorderList = loaded;
    return (
      <ReorderList label={label} items={items} getKey={(x) => x} getText={(x) => x} onReorder={onReorder}>
        {(x) => children(x, true)}
      </ReorderList>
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
