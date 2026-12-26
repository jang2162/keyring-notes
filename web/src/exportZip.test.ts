// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { exportNodeZip } from "./exportZip";
import { gathered } from "./saveFile";

const env = vi.hoisted(() => ({
  tauri: false,
  made: "" as string | AsyncIterable<Uint8Array>,
  path: "/x/a.zip" as string | null,
  files: new Map<string, number[]>(),
  calls: [] as string[],
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => env.tauri }));
vi.mock("./api", () => ({ api: { nodeZip: async () => env.made } }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async (o: { defaultPath: string }) => (env.calls.push(`save ${o.defaultPath}`), env.path) }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  writeFile: async (p: string, d: Uint8Array, o: { append: boolean }) => void env.files.set(p, [...(o.append ? (env.files.get(p) ?? []) : []), ...d]),
  remove: async (p: string) => void env.files.delete(p),
}));

async function* chunks(...list: number[][]) {
  for (const c of list) yield Uint8Array.from(c);
}
afterEach(() => {
  Object.assign(env, { tauri: false, made: "", path: "/x/a.zip", files: new Map(), calls: [] });
  vi.restoreAllMocks();
});

describe("노드 ZIP 저장", () => {
  it("조각을 모아 넘기고 하나도 잃지 않는다", async () => {
    const out: number[][] = [];
    for await (const c of gathered(chunks([1], [2, 3], [], [4], [5]), 3)) out.push([...c]);
    expect(out).toEqual([
      [1, 2, 3],
      [4, 5],
    ]);
  });

  it("서버 볼트는 받은 주소를 노드 이름으로 내려받는다", async () => {
    env.made = "/api/node/zip?path=x";
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(`${this.getAttribute("href")} ${this.download}`);
    });
    expect(await exportNodeZip("업무/과제")).toBe("started");
    expect(clicked).toEqual(["/api/node/zip?path=x 과제.zip"]);
  });

  it("앱은 고른 자리의 옛 파일을 덮어쓰고 이어 쓴다. 고르지 않으면 쓰지 않는다", async () => {
    env.tauri = true;
    env.files.set("/x/a.zip", [9, 9, 9]);
    const big = Array.from({ length: 4 * 1024 * 1024 }, () => 7);
    env.made = chunks(big, [1, 2]);
    expect(await exportNodeZip("업무/과제")).toBe("saved");
    expect(env.calls).toEqual(["save 과제.zip"]);
    expect(env.files.get("/x/a.zip")!.length).toBe(big.length + 2);
    env.path = null;
    env.files.clear();
    env.made = chunks([1]);
    expect(await exportNodeZip("업무/과제")).toBe("canceled");
    expect(env.files.size).toBe(0);
  });

  it("앱에서 도중에 실패하면 반쪽 파일을 지우고 던진다", async () => {
    env.tauri = true;
    env.made = (async function* () {
      yield new Uint8Array(4 * 1024 * 1024);
      throw new Error("읽지 못함");
    })();
    await expect(exportNodeZip("업무/과제")).rejects.toThrow("읽지 못함");
    expect(env.files.size).toBe(0);
  });
});
