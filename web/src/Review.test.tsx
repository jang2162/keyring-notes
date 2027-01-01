// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "./i18n";
import { ReviewPanel } from "./Review";
import { askBox, askButtons, askOk } from "./ui.testkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Json = Record<string, unknown>;
const text = (path: string, before: string | null, after: string | null, more: Json = {}) => ({
  path,
  before,
  after,
  beforeHash: before === null ? null : `h:${before}`,
  afterHash: after === null ? null : `h:${after}`,
  binary: false,
  ...more,
});
const proposal = (id: string, path: string, more: Json = {}) => ({
  id,
  status: "pending",
  agent: "봇",
  message: "변경 1건",
  createdAt: "2026-01-01T00:00:00Z",
  ops: [],
  preview: [text(path, "앞\n", `${id} 뒤\n`)],
  seen: [{ path, before: "b", after: id }],
  ...more,
});
type P = ReturnType<typeof proposal>;

let root: Root;
let el: HTMLElement;
let all: P[];
let posts: { url: string; body: Json }[];
/** 상세의 답을 가로챈다 */
let detail: (id: string) => Response | Promise<Response> | null;
let approve: (id: string, body: Json) => Response;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  setLanguage("ko");
  vi.useFakeTimers();
  posts = [];
  all = [proposal("p1", "업무/가.md"), proposal("p2", "업무/나.md"), proposal("p3", "업무/다.md")];
  detail = () => null;
  approve = (id) => {
    all.find((p) => p.id === id)!.status = "approved";
    return json({});
  };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url, "http://x");
    const body = init?.body ? (JSON.parse(String(init.body)) as Json) : {};
    if (init?.method === "POST") {
      posts.push({ url: pathname, body });
      const [, id, what] = /proposals\/([^/]+)\/(\w+)$/.exec(pathname)!;
      if (what === "approve") return approve(id!, body);
      all.find((p) => p.id === id)!.status = "rejected";
      return json({});
    }
    if (pathname.endsWith("settings")) return json({ reviewPaths: [] });
    const one = /proposals\/([^/]+)$/.exec(pathname);
    if (one) return (await detail(one[1]!)) ?? json(all.find((p) => p.id === one[1]));
    return json({
      data: all.map(({ preview, ...p }) => ({
        ...p,
        stale: false,
        files: preview.map((f) => ({ path: f.path, change: f.beforeHash === null ? "add" : f.afterHash === null ? "delete" : "modify", binary: f.binary })),
      })),
      nextCursor: null,
    });
  });
  el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
});
afterEach(async () => {
  await act(async () => root.unmount());
  el.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const show = async (props: { at?: string; version?: number } = {}) => {
  await act(async () =>
    root.render(<ReviewPanel version={0} at={null} onClose={() => undefined} onChanged={() => undefined} onOpen={() => undefined} {...props} />),
  );
  await pass(0);
};
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name);
const click = async (b: HTMLElement | null | undefined) => {
  await act(async () => b!.click());
  await pass(0);
};
/** 손가락·마우스·키보드로 누르기 시작하고 떼는 것까지 */
const press = async (b: HTMLElement, how: "pointer" | "Enter" | " ", held = 0) => {
  const fire = (e: Event) => act(async () => void b.dispatchEvent(e));
  if (how === "pointer") await fire(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, width: 1, height: 1 }));
  else await fire(new KeyboardEvent("keydown", { key: how, bubbles: true, cancelable: true }));
  await pass(held);
  if (how === "pointer") await fire(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }));
  else await fire(new KeyboardEvent("keyup", { key: how, bubbles: true, cancelable: true }));
  await act(async () => b.click());
  await pass(0);
};
const titles = () => [...document.querySelectorAll(".review-list li")].map((li) => li.textContent);
const shown = () => document.querySelector(".review-detail h3")?.textContent;
const approved = () => posts.filter((p) => p.url.endsWith("/approve"));

describe("변경 검토", () => {
  it("제안을 노트 이름으로 보이고, 첫 제안의 변경을 바로 보인다", async () => {
    await show();
    expect(titles().map((x) => x!.slice(0, 1))).toEqual(["가", "나", "다"]);
    expect(titles()[0]).toContain("수정");
    expect(titles()[0]).toContain("봇");
    expect(shown()).toBe("가");
    expect(document.querySelector("ins")!.textContent).toContain("p1 뒤");
  });

  it("골라서 열면 그 제안부터 보인다", async () => {
    await show({ at: "p2" });
    expect(shown()).toBe("나");
  });

  it("승인하면 화면에 보인 변경을 함께 보내고 다음 제안이 나온다", async () => {
    await show();
    await pass(1000);
    await click(button("승인"));
    expect(approved()).toEqual([{ url: expect.stringContaining("p1/approve"), body: { seen: [{ path: "업무/가.md", before: "b", after: "p1" }] } }]);
    expect(shown()).toBe("나");
    expect(document.body.textContent).toContain("‘가’");
  });

  it("옛 서버는 표를 주지 않는다. 그래도 승인된다", async () => {
    all = [proposal("p1", "업무/가.md", { seen: undefined })];
    await show();
    await pass(1000);
    await click(button("승인"));
    expect(approved().map((p) => p.body)).toEqual([{}]);
  });

  describe("저절로 나온 제안은 1초 동안 승인되지 않는다", () => {
    it.each(["pointer", "Enter", " "] as const)("잠긴 동안 누르면 다시 센다 (%s)", async (how) => {
      await show();
      await pass(1000);
      await press(button("승인")!, how);
      expect(approved()).toHaveLength(1);
      for (let i = 0; i < 3; i++) {
        await pass(700);
        await press(button("승인")!, how);
      }
      expect(approved()).toHaveLength(1);
      await pass(999);
      expect(button("승인")!.getAttribute("aria-disabled")).toBe("true");
      await pass(1);
      expect(button("승인")!.getAttribute("aria-disabled")).not.toBe("true");
      await press(button("승인")!, how);
      expect(approved().map((p) => p.url.slice(-10))).toEqual(["p1/approve", "p2/approve"]);
    });

    it("잠긴 동안 누르기 시작했으면 풀린 뒤에 떼도 승인되지 않는다", async () => {
      await show();
      await pass(900);
      await press(button("승인")!, "pointer", 1500);
      expect(approved()).toEqual([]);
    });

    it("잠긴 동안 눌렀다가 밖에서 뗐으면, 풀린 뒤 낭독기의 클릭(누름이 오지 않는다)은 헛되지 않는다", async () => {
      await show();
      await pass(500);
      await act(async () => void button("승인")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 })));
      await act(async () => void document.body.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 })));
      await pass(1500);
      await click(button("승인"));
      expect(approved()).toHaveLength(1);
    });

    it("거절은 잠그지 않는다", async () => {
      await show();
      await click(button("거절"));
      expect(askBox()).not.toBeNull();
      await click(askButtons()[0]);
    });
  });

  describe("변경이 다 보이지 않으면 승인할 수 없다", () => {
    it("받는 중이면", async () => {
      let give: (r: Response) => void = () => {};
      detail = () => new Promise<Response>((r) => (give = r));
      await show();
      await pass(3000);
      expect(button("승인")!.getAttribute("aria-disabled")).toBe("true");
      await click(button("승인"));
      expect(approved()).toEqual([]);
      await act(async () => give(json(all[0])));
      await pass(1000);
      await click(button("승인"));
      expect(approved()).toHaveLength(1);
    });

    it("읽지 못했으면 이유와 다시 시도를 보이고 승인을 두지 않는다", async () => {
      detail = () => json({ error: "internal", code: "internal", message: "x" }, 500);
      await show();
      expect(button("승인")).toBeUndefined();
      expect(document.querySelector('.review-detail [role="alert"]')).not.toBeNull();
      detail = () => null;
      await click(button("다시 시도"));
      expect(button("승인")).toBeDefined();
    });

    it("지금 적용할 수 없으면 이유와 할 일을 보이고 승인을 두지 않는다. 거절은 된다", async () => {
      all = [proposal("p1", "업무/가.md", { seen: [], blocked: { code: "conflict_path", params: { path: "업무/가.md" } } })];
      await show();
      await pass(2000);
      expect(button("승인")).toBeUndefined();
      expect(document.body.textContent).toContain("다른 곳에서 먼저 변경했습니다: 업무/가.md");
      expect(document.body.textContent).toContain("거절하거나 에이전트에게 다시 요청하세요");
      await click(button("거절"));
      await click(askOk());
      expect(posts[0]!.url).toContain("p1/reject");
    });
  });

  it("보는 동안 노트가 바뀌어 거절당하면 새 변경을 보이고 다시 잠근다", async () => {
    await show();
    await pass(1000);
    approve = () => json({ error: "conflict", code: "proposal_changed", params: {}, currentHash: null }, 409);
    all[0] = proposal("p1", "업무/가.md", {
      preview: [text("업무/가.md", "사람이 고침\n", "새로 계산한 글\n")],
      seen: [{ path: "업무/가.md", before: "b2", after: "a2" }],
    });
    await click(button("승인"));
    expect(shown()).toBe("가");
    expect(document.querySelector("ins")!.textContent).toContain("새로 계산한 글");
    expect(document.body.textContent).toContain("새 변경 내용을 확인하세요");
    await click(button("승인"));
    expect(approved()).toHaveLength(1);
    await pass(1000);
    approve = () => json({});
    await click(button("승인"));
    expect(approved()[1]!.body).toEqual({ seen: [{ path: "업무/가.md", before: "b2", after: "a2" }] });
  });

  it("볼트가 바뀌면 다시 받아 보고, 같으면 잠그지 않고 다르면 잠근다", async () => {
    await show();
    await pass(1000);
    await show({ version: 1 });
    expect(button("승인")!.getAttribute("aria-disabled")).not.toBe("true");
    all[0] = proposal("p1", "업무/가.md", { preview: [text("업무/가.md", "앞\n", "달라진 글\n")], seen: [{ path: "업무/가.md", before: "b", after: "x" }] });
    await show({ version: 2 });
    expect(document.querySelector("ins")!.textContent).toContain("달라진 글");
    expect(button("승인")!.getAttribute("aria-disabled")).toBe("true");
  });

  describe("미리 볼 수 없는 파일", () => {
    const file = (path: string, before: number | null, after: number | null, hashes: [string | null, string | null]) => ({
      path,
      before: null,
      after: null,
      beforeHash: hashes[0],
      afterHash: hashes[1],
      binary: true,
      size: { before, after },
    });

    it("이름과 크기를 보이고, 승인하기 전에 한 번 더 묻는다. 취소에서 시작한다", async () => {
      all = [proposal("p1", "업무/그림.png", { preview: [file("업무/그림.png", 2048, 4096, ["h1", "h2"]), text("업무/가.md", "앞\n", "뒤\n")] })];
      await show();
      await pass(1000);
      expect(document.querySelector(".review-detail")!.textContent).toMatch(/2 KB.*4 KB/);
      expect(document.querySelector<HTMLImageElement>(".review-detail img")!.src).toContain(encodeURIComponent("업무/그림.png"));
      await click(button("승인"));
      expect(approved()).toEqual([]);
      expect(askBox()!.textContent).toContain("내용을 보지 않고 승인할까요?");
      expect(askBox()!.textContent).toContain("그림.png (4 KB)");
      await click(askButtons()[0]);
      expect([askBox(), approved()]).toEqual([null, []]);
      await click(button("승인"));
      await click(askOk());
      expect(approved()).toHaveLength(1);
    });

    it("이미 있는 파일을 옮기거나 지우는 것은 내용을 볼 수 있어 묻지 않는다", async () => {
      all = [
        proposal("p1", "업무/옛.pdf", {
          preview: [file("업무/옛.pdf", 10, null, ["h1", null]), file("업무/새.pdf", null, 10, [null, "h1"]), file("업무/버릴 것.pdf", 10, null, ["h9", null])],
        }),
      ];
      await show();
      await pass(1000);
      await click(button("승인"));
      expect(askBox()).toBeNull();
      expect(approved()).toHaveLength(1);
    });

    it("읽을 수 없는 노트가 있으면 그렇다고 하고 승인을 두지 않는다. 거절은 된다", async () => {
      all = [proposal("p1", "업무/가.md", { preview: [text("업무/가.md", null, null, { beforeHash: "h1", afterHash: "h2", hidden: true })] })];
      await show();
      await pass(1000);
      expect(document.body.textContent).toContain("볼 수 있는 권한이 없습니다");
      expect(button("승인")).toBeUndefined();
      expect(button("거절")).toBeDefined();
    });
  });

  it("거절은 이유 칸의 Enter 로 되지 않고, 취소는 아무것도 하지 않고, 빨간 버튼을 눌러야 된다", async () => {
    await show();
    await click(button("거절"));
    const input = askBox()!.querySelector("input")!;
    for (const kind of ["keydown", "keypress", "keyup"])
      act(() => void input.dispatchEvent(new KeyboardEvent(kind, { key: "Enter", keyCode: 13, charCode: 13, bubbles: true, cancelable: true })));
    await pass(0);
    expect(posts).toEqual([]);
    expect(askBox()!.textContent).toContain("승인할 수 없습니다");
    await click(askButtons()[0]);
    expect([askBox(), posts]).toEqual([null, []]);
    await click(button("거절"));
    await click(askOk());
    expect(posts.map((p) => p.url.slice(-9))).toEqual(["p1/reject"]);
    expect(shown()).toBe("나");
  });

  it("에이전트가 적은 메시지는 상세에 보이고, 저절로 붙은 것은 보이지 않는다", async () => {
    all = [proposal("p1", "업무/가.md", { message: "회의 내용 정리" }), proposal("p2", "업무/나.md")];
    await show();
    expect(document.querySelector(".review-detail")!.textContent).toContain("회의 내용 정리");
    await show({ at: "p2" });
    expect(document.body.textContent).not.toContain("변경 1건");
  });
});
