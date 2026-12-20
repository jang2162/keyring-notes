import { describe, expect, it } from "vitest";
import { acceptedIds, carries, named, settleItem, stack, type OutboxItem, type QueueInput } from "./outbox";

const copy = (p: string) => p.replace(".md", " (사본).md");
const put = (before: OutboxItem | undefined, next: Partial<QueueInput>, id: string) =>
  stack(before, { path: "a.md", content: "", baseHash: "h0", baseContent: "가\n나\n다", ...next }, id, "t", copy);

describe("대기열에 글 넣기", () => {
  const first = put(undefined, { content: "가1\n나\n다" }, "1").item;

  it("이 창이 이어 쓴 글은 바꾸고 처음 시작한 버전을 지킨다", () => {
    const { item, aside } = put(first, { content: "가12\n나\n다", baseHash: "h9", baseContent: "딴 글", from: { id: "1", content: "가1\n나\n다" } }, "2");
    expect(item).toMatchObject({ id: "2", content: "가12\n나\n다", baseHash: "h0", baseContent: "가\n나\n다", after: ["1"] });
    expect(aside).toBeUndefined();
  });

  it("다른 창이 넣은 글은 합친다. 합친 글에는 새 이름이 붙고 두 글을 모두 이어받는다", () => {
    const { item } = put(first, { content: "가\n나\n다2" }, "2");
    expect(item).toMatchObject({ id: "2+", content: "가1\n나\n다2", after: ["1", "2"] });
    // 첫 창이 자기 글을 이어 써도 다른 창의 글이 남는다
    const next = put(item, { content: "가1 더\n나\n다", from: { id: "1", content: "가1\n나\n다" } }, "3").item;
    expect(next).toMatchObject({ content: "가1 더\n나\n다2", baseHash: "h0" });
  });

  it("서로 다른 서버 버전에서 시작한 두 글도 합친다. 기준은 나중 창의 것이다", () => {
    const { item } = put(first, { content: "가\n나\n다\n서버\n끝", baseHash: "h1", baseContent: "가\n나\n다\n서버" }, "2");
    expect(item).toMatchObject({ content: "가1\n나\n다\n서버\n끝", baseHash: "h1", baseContent: "가\n나\n다\n서버" });
  });

  it("같은 곳을 다르게 고쳤으면 있던 글을 새 문서로 따로 남긴다", () => {
    const { item, aside } = put(first, { content: "가2\n나\n다" }, "2");
    expect(item).toMatchObject({ path: "a.md", id: "2", content: "가2\n나\n다" });
    expect(aside).toMatchObject({ path: "a (사본).md", content: "가1\n나\n다", baseHash: null, copy: true });
  });

  it("따로 남기는 글이 잠겨 있었어도 사본은 잠그지 않는다", () => {
    const locked: OutboxItem = { path: "a.md", content: "---\nlocked: true\n---\n옛 글", baseHash: "h0", queuedAt: "t0" };
    expect(put(locked, { content: "새 글" }, "2").aside).toMatchObject({ content: "옛 글" });
  });

  it("마지막 속성을 고친 글과 다른 창이 본문을 고친 글도 합친다. 사이에 수정 시각이 적혔어도 같다", () => {
    const at = (status: string, edited: string, body: string) => `---\nstatus: ${status}\n${edited}---\n${body}`;
    const [t1, t2] = ["edited: 2026-12-20T01:00:00Z\n", "edited: 2026-12-20T02:00:00Z\n"];
    const base = { baseContent: at("초안", t1, "가\n나\n다") };
    const other = put(undefined, { ...base, content: at("초안", t2, "가\n나\n다2") }, "1").item;
    const { item, aside } = put(other, { ...base, content: at("끝", t1, "가\n나\n다") }, "2");
    expect(aside).toBeUndefined();
    expect(item.content).toBe(at("끝", t2, "가\n나\n다2"));
    // 보내는 사이 속성을 더 고쳤고, 서버는 받은 글에 시각을 적었다
    const gone = put(undefined, { ...base, content: at("초안", "", "가1") }, "3").item;
    const more = put(gone, { ...base, content: at("끝", "", "가1"), from: { id: "3", content: gone.content } }, "4").item;
    expect(settleItem(more, gone, { hash: "h1", content: at("초안", t2, "가1\n에이전트") })).toMatchObject({
      content: at("끝", t2, "가1\n에이전트"),
      baseHash: "h1",
    });
  });

  it("기준 글이 없는 옛 대기분은 합치지 않고 따로 남긴다. 그 글을 열어 이어 쓴 것이면 바꾼다", () => {
    const old: OutboxItem = { path: "a.md", content: "옛 글", baseHash: "h0", queuedAt: "t0" };
    expect(put(old, { content: "새 글" }, "2").aside).toMatchObject({ content: "옛 글" });
    const inherit = put(old, { content: "옛 글 더", from: { id: named(old).id, content: "옛 글" } }, "2");
    expect(inherit.aside).toBeUndefined();
    expect(inherit.item).toMatchObject({ content: "옛 글 더", baseHash: "h0" });
  });

  it("옛 판의 창이 이름을 두고 글만 바꿨으면 그 이름의 글로 읽지 않고, 이어 쓴 글과 합친다", () => {
    const over = { ...first, content: "가1\n나\n다 옛 창" };
    expect(carries(named(first), "1")).toBe(true);
    expect(carries(named(over), "1")).toBe(false);
    expect(named(over)).toMatchObject({ content: over.content, after: [] });
    const { item, aside } = put(over, { content: "가1 더\n나\n다", from: { id: "1", content: first.content } }, "2");
    expect([item.content, aside?.content]).toEqual(["가1 더\n나\n다", over.content]);
    // 글이 바뀔 때마다 다른 이름이다. 앞의 글을 읽어 둔 창이 자기 글이 아직 있다고 믿지 않게
    expect(named({ ...over, content: "또" }).id).not.toBe(named(over).id);
  });

  it("지문이 없는 대기분은 적힌 이름 그대로 읽는다", () => {
    const { mark: _, ...plain } = first;
    expect(named(plain)).toMatchObject({ id: "1", after: [] });
  });
});

describe("보낸 글 걷기", () => {
  const first = put(undefined, { content: "가1\n나\n다" }, "1").item;
  const second = put(first, { content: "가1\n나\n다2", from: { id: "1", content: first.content } }, "2").item;
  const gone = { path: "a.md", id: "1", content: first.content };

  it("보낸 글 그대로면 지운다", () => {
    expect(settleItem(first, gone)).toBeNull();
  });

  it("그사이 얹힌 글은 남기고, 서버가 받은 내용으로 기준을 옮긴다", () => {
    expect(settleItem(second, gone, { hash: "h1", content: "가1\n나\n다" })).toMatchObject({
      content: "가1\n나\n다2",
      baseHash: "h1",
      baseContent: "가1\n나\n다",
    });
  });

  it("이어받지 않은 글이면 건드리지 않는다", () => {
    const other = put(undefined, { content: "딴 글" }, "9").item;
    expect(settleItem(other, gone, { hash: "h1", content: "x" })).toEqual(other);
    // 이름은 같은데 글이 다르다(옛 버전의 창)
    expect(settleItem({ ...first, content: "옛 창의 글" }, gone)).toMatchObject({ content: "옛 창의 글" });
  });

  it("함께 받은 글의 이름: 이어받은 앞선 글까지, 나중 글은 빼고", () => {
    expect(acceptedIds(second, { path: "a.md", id: "2", content: second.content })).toEqual(["1", "2"]);
    expect(acceptedIds(second, gone)).toEqual(["1"]);
    expect(acceptedIds(undefined, gone)).toEqual(["1"]);
  });
});
