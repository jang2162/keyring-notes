import { describe, expect, it, vi } from "vitest";
import { renderMermaid } from "./mermaid";

// 진짜 mermaid 처럼 테마는 전역 설정이고, 그리는 도중에 읽는다. 첫 그림이 가장 오래 걸린다
const state = vi.hoisted(() => ({ theme: "", delay: 30, drawing: 0, most: 0 }));
vi.mock("mermaid", () => ({
  default: {
    initialize: (o: { theme: string }) => {
      state.theme = o.theme;
    },
    render: async (_id: string, src: string) => {
      state.most = Math.max(state.most, ++state.drawing);
      await new Promise((r) => setTimeout(r, (state.delay -= 10)));
      state.drawing--;
      if (src === "깨짐") throw new Error("parse");
      return { svg: `${src}:${state.theme}` };
    },
  },
}));
vi.stubGlobal("document", { getElementById: () => null });

describe("renderMermaid", () => {
  it("하나씩 그려 화면(어두움)과 인쇄(밝음)를 함께 시켜도 저마다의 색이다. 하나가 실패해도 뒤는 그린다", async () => {
    const all = await Promise.allSettled([renderMermaid("화면", true), renderMermaid("깨짐", true), renderMermaid("인쇄", false)]);
    expect(all.map((r) => (r.status === "fulfilled" ? r.value : "오류"))).toEqual(["화면:dark", "오류", "인쇄:default"]);
    expect(state.most).toBe(1);
  });
});
