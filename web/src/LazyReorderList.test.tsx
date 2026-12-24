// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("워크스페이스 순서 목록을 따로 불러오기", () => {
  let root: Root;
  let host: HTMLElement;
  beforeEach(() => {
    vi.resetModules();
    host = document.body.appendChild(document.createElement("div"));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.doUnmock("./reorderList");
  });
  const show = async () => {
    const { LazyReorderList } = await import("./LazyReorderList");
    root = createRoot(host);
    act(() =>
      root.render(
        <LazyReorderList label="순서" items={["가", "나"]} onReorder={() => {}}>
          {(x, draggable) => <button type="button">{`${x} ${draggable ? "끌기" : "단추"}`}</button>}
        </LazyReorderList>,
      ),
    );
  };
  /** act 안에서 기다리면 화면이 바뀌지 않으므로 짧게 끊어 되풀이한다 */
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await act(() => new Promise<void>((r) => setTimeout(r, 20)));
  };
  const texts = () => [...host.querySelectorAll("button")].map((b) => b.textContent).filter((x) => /끌기|단추/.test(x!));

  it("불러오는 동안은 자리만 잡고, 다 오면 끄는 목록을 그린다", async () => {
    await show();
    expect(host.querySelector<HTMLElement>("[role=group]")!.style.visibility).toBe("hidden");
    await until(() => texts()[0] === "가 끌기");
    expect(texts()).toEqual(["가 끌기", "나 끌기"]);
    expect(host.querySelector("[role=group][style]")).toBeNull();
  });

  it("불러오지 못하면 줄이 보이고, 옮기는 단추를 그리게 알린다", async () => {
    vi.doMock("./reorderList", () => {
      throw new Error("오프라인");
    });
    await show();
    await until(() => host.querySelector<HTMLElement>("[role=group]")!.style.visibility === "");
    expect(host.querySelector<HTMLElement>("[role=group]")!.style.visibility).toBe("");
    expect(texts()).toEqual(["가 단추", "나 단추"]);
  });

  it("오래 안 오면 단추로 보이고, 그 뒤에 와도 쓰고 있는 목록을 바꾸지 않는다", async () => {
    let arrive!: () => void;
    const late = new Promise<void>((r) => (arrive = r));
    vi.doMock("./reorderList", async (original) => {
      await late;
      return original();
    });
    await show();
    await until(() => host.querySelector<HTMLElement>("[role=group]")!.style.visibility === "");
    expect(texts()).toEqual(["가 단추", "나 단추"]);
    arrive();
    const { loadReorderList } = await import("./LazyReorderList");
    await act(async () => void (await loadReorderList()));
    expect(texts()).toEqual(["가 단추", "나 단추"]);
  });

  it("줄 안에서 누른 Esc 가 창을 닫는다. 누르고 있는 것은 넘기지 않는다", async () => {
    const [{ LazyReorderList }, { Modal }] = await Promise.all([import("./LazyReorderList"), import("./Modal")]);
    const onClose = vi.fn();
    root = createRoot(host);
    act(() =>
      root.render(
        <Modal title="설정" onClose={onClose} backClose={false}>
          <LazyReorderList label="순서" items={["가", "나"]} onReorder={() => {}}>
            {(x) => <button type="button">{`${x} 이름`}</button>}
          </LazyReorderList>
        </Modal>,
      ),
    );
    const find = () => [...document.querySelectorAll<HTMLElement>("[role=row] button")].find((b) => b.textContent === "가 이름");
    await until(() => !!find());
    const esc = (repeat: boolean) =>
      act(async () => void find()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, repeat })));
    act(() => find()!.focus());
    await esc(true);
    expect(onClose).not.toHaveBeenCalled();
    await esc(false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("다른 파일이 ReorderList 를 바로 가져와 첫 화면 번들로 되돌리지 않는다", () => {
    const files = import.meta.glob<string>("./**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });
    const users = Object.keys(files).filter((f) => !f.includes(".test.") && /\bReorderList\b[^;]*from "@develma\/ui"/.test(files[f]));
    expect(users).toEqual(["./reorderList.ts"]);
  });
});
