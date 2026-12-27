import { parseVaultSettings } from "@keyring-notes/core";
import { afterEach, describe, expect, it } from "vitest";
import { Renderer, RenderTimeout } from "../src/share/renderer.js";
import type { RenderJob } from "../src/share/worker.js";

const job = (o: Partial<RenderJob> = {}): RenderJob => ({ path: "W/a.md", members: [["W/a.md", ""]], base: "/s/T", secret: "s", suffix: "", ...o });
const daily = { settings: parseVaultSettings(null), roots: ["W"] };
let r: Renderer;
afterEach(() => r.close());

describe("그리는 스레드", () => {
  it("오래 걸리면 그만두고, 새 스레드가 볼트의 경로를 다시 받아 다음 것을 그린다", async () => {
    r = new Renderer(1500);
    r.setPaths(new Set(["W/a.md", "W/그림.png"]), daily);
    const read = async () => "![[그림.png]]";
    expect((await r.render(job(), read)).files.map(([, p]) => p)).toEqual(["W/그림.png"]);
    await expect(r.render(job(), () => new Promise(() => undefined))).rejects.toBeInstanceOf(RenderTimeout);
    expect((await r.render(job(), read)).files.map(([, p]) => p)).toEqual(["W/그림.png"]);
  });

  it("파일이 늘거나 줄면 가리키는 곳이 달라진 노트만 알려 준다", async () => {
    r = new Renderer();
    const paths = new Set(["W/a.md", "W/그림.png"]);
    r.setPaths(paths, daily);
    const [a, b] = [await r.render(job(), async () => "![[그림.png]] ![[없음.png]]"), await r.render(job(), async () => "[[a]]")];
    paths.add("W/없음.png");
    r.setPaths(paths, daily, { add: ["W/없음.png"], remove: [] });
    expect(
      await r.check([
        ["a", a.refs],
        ["b", b.refs],
      ]),
    ).toEqual(["a"]);
  });

  it("고정한 공유는 그때의 풀이로만 푼다", async () => {
    r = new Renderer();
    r.setPaths(new Set(["W/a.md", "W/그림.png"]), daily);
    const got = await r.render(job({ links: { "W/a.md": { "옛 그림.png": "W/옛 그림.png" } } }), async () => "![[그림.png]] ![[옛 그림.png]]");
    expect(got.files.map(([, p]) => p)).toEqual(["W/옛 그림.png"]);
  });
});
