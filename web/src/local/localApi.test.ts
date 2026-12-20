import { LocalVault, MemoryStore, setLocked, sha256Hex } from "@keyring-notes/core";
import { describe, expect, it } from "vitest";
import { ApiError } from "../api";
import { createLocalApi } from "./localApi";

describe("로컬 볼트 노드 삭제", () => {
  it("미리 읽은 해시를 볼트에 넘겨, 그 사이 바뀌었으면 서버처럼 409 로 지우지 않는다", async () => {
    const store = new MemoryStore();
    store.touch("N.md", "노드");
    const vault = new LocalVault(store, { author: "A" });
    await vault.open();
    const api = createLocalApi(vault);
    const stale = (await api.read("N.md")).hash;
    await vault.write("N.md", "그 사이 고친 글", stale);
    const err = await api.deleteNode("N", [{ path: "N.md", hash: stale }]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect(await store.read("N.md")).not.toBeNull();
    await api.deleteNode("N", [{ path: "N.md", hash: (await api.read("N.md")).hash }]);
    expect(await store.read("N.md")).toBeNull();
  });

  it("지우기 전에 노트와 첨부의 해시를 한 번에 준다. 없는 것은 null 이다", async () => {
    const store = new MemoryStore();
    store.touch("N.md", "노드");
    const vault = new LocalVault(store, { author: "A" });
    await vault.open();
    const api = createLocalApi(vault);
    await vault.putFile("N/그림.png", new Uint8Array([1, 2, 3]));
    const states = await api.fileStates(["N.md", "N/그림.png", "N/없음.md", "N/없음.png"]);
    expect(states.map((s) => s.hash)).toEqual([(await api.read("N.md")).hash, await sha256Hex(new Uint8Array([1, 2, 3])), null, null]);
    const files = states.slice(0, 2).map((s) => ({ path: s.path, hash: s.hash! }));
    expect((await api.deleteNode("N", files)).deleted.sort()).toEqual(["N.md", "N/그림.png"]);
  });

  it("노트와 첨부를 잠근 노트를 함께 준다", async () => {
    const store = new MemoryStore();
    store.touch("N.md", setLocked("노드", true));
    store.touch("M.md", "안 잠긴 노트");
    const vault = new LocalVault(store, { author: "A" });
    await store.write("N/그림.png", new Uint8Array([1]));
    await vault.open();
    const states = await createLocalApi(vault).fileStates(["N.md", "N/그림.png", "N/없음.md", "M.md"]);
    expect(states.map((s) => s.locked)).toEqual(["N.md", "N.md", "N.md", undefined]);
    expect(states[1].hash).toBe(await sha256Hex(new Uint8Array([1])));
  });
});
