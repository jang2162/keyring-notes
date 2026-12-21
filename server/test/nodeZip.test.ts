import { rm, symlink, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { zipChunks } from "@keyring-notes/core";
import { collect, readZip } from "../../packages/core/test/readZip.js";
import type { Level } from "../src/access.js";
import { createApp } from "../src/app.js";
import { BackupService } from "../src/backup.js";
import { ConfigStore } from "../src/config.js";
import { ScopedVault } from "../src/scoped.js";
import { agentPrincipal, openVault, ownerPrincipal, tempDir } from "./helpers.js";

let cleanup: () => Promise<void>;
let env: Awaited<ReturnType<typeof setup>>;

async function setup() {
  const t = await tempDir("keyring-node-zip-");
  cleanup = t.cleanup;
  const v = await openVault(path.join(t.dir, "vault"));
  const owner = new ScopedVault(v.vault, ownerPrincipal, v.index, v.wiki);
  const agent = (rules: Record<string, Level>) => new ScopedVault(v.vault, agentPrincipal("bot", rules), v.index, v.wiki);
  return { ...v, dir: t.dir, owner, agent };
}

beforeEach(async () => {
  env = await setup();
});
afterEach(async () => {
  env.index.close();
  await cleanup();
});

const zipOf = async (s: ScopedVault, node: string) => collect(zipChunks((await s.exportNode(node)).entries));
const namesOf = async (s: ScopedVault, node: string) => readZip(await zipOf(s, node)).map((f) => f.name);
const put = (p: string, text = p) => ({ op: "put" as const, path: p, data: Buffer.from(text) });
const write = (p: string, content: string) => ({ op: "write" as const, path: p, content, baseHash: null });

describe("노드 ZIP: 권한", { timeout: 20_000 }, () => {
  beforeEach(async () => {
    await env.owner.batch([
      write("업무/과제.md", "![[도면.png]] ![[급여.png]] [표](비밀/급여%20표.pdf) [[비밀/계획]]\n![[비밀/급여.png]]"),
      write("업무/과제/하위.md", "![x](../첨부/사진.png)"),
      write("업무/과제/감춤.md", "![[감춤 그림.png]]"),
      write("업무/비밀/계획.md", "# 계획"),
      put("업무/첨부/도면.png"),
      put("업무/첨부/사진.png"),
      put("업무/첨부/감춤 그림.png"),
      put("업무/비밀/급여.png"),
      put("업무/비밀/급여 표.pdf"),
    ]);
  });
  const rules = { 업무: "read", "업무/비밀": "hidden", "업무/과제/감춤": "hidden" } as const;

  it("소유자는 노트·하위·첨부와 가리키는 노드 밖 첨부를 볼트 경로 그대로 받는다", async () => {
    expect(await namesOf(env.owner, "업무/과제")).toEqual(
      [
        "업무/과제.md",
        "업무/과제/하위.md",
        "업무/과제/감춤.md",
        "업무/첨부/도면.png",
        "업무/첨부/사진.png",
        "업무/첨부/감춤 그림.png",
        "업무/비밀/급여.png",
        "업무/비밀/급여 표.pdf",
      ].sort(),
    );
  });

  it("숨긴 노트·첨부와 숨긴 노트만 가리키는 첨부는 담지 않는다", async () => {
    expect(await namesOf(env.agent(rules), "업무/과제")).toEqual(["업무/과제.md", "업무/과제/하위.md", "업무/첨부/도면.png", "업무/첨부/사진.png"].sort());
  });

  it("숨긴 첨부는 이름의 정규화만 다르게 적어도, 코드 안에 적어도 없는 파일과 같다", async () => {
    const hidden = `업무/비밀/${"설계도".normalize("NFD")}.png`;
    const link = (name: string) => `![](비밀/${name}.png) \`![[비밀/${name}.png]]\` ![](비밀/${name.normalize("NFD")}.png) <img src="/업무/비밀/${name}.png">`;
    await env.owner.batch([write("업무/가.md", link("설계도")), write("업무/나.md", link("없는것"))]);
    await writeFile(path.join(env.vault.root, hidden), "비밀");
    await env.vault.absorbOutsideChanges();
    const zips = [await zipOf(env.agent(rules), "업무/가"), await zipOf(env.agent(rules), "업무/나")].map(readZip);
    expect(zips.map((z) => z.map((f) => f.name))).toEqual([["업무/가.md"], ["업무/나.md"]]);
    // 숨기지 않은 사람에게는 들어간다 — 위가 이름을 못 찾아서 통과한 것이 아니다
    expect(await namesOf(env.owner, "업무/가")).toEqual(["업무/가.md", hidden.normalize("NFC")]);
  });

  it("숨긴 첨부는 미리보기처럼 푸는 이름과 주소로도 없는 파일과 같다", async () => {
    const names = ["그림[1].png", "그림#1.png", "정말?.png", "a((x)).png", "a%231.png"];
    const link = (dir: string) =>
      names
        .flatMap((n) => [
          `![[${n}]]`,
          `![[업무/${dir}/${n}]]`,
          `![](${dir}/${n})`,
          `![](/${dir}/${n})`,
          `![](../../../../업무/${dir}/${n})`,
          `![](<${dir}/${n}>)`,
        ])
        .join("\n");
    await env.owner.batch([write("업무/가.md", link("비밀")), write("업무/나.md", link("없음"))]);
    // 앱은 이런 이름을 받지 않으므로 밖에서 넣는다
    for (const n of names) await writeFile(path.join(env.vault.root, "업무/비밀", n), "비밀");
    await writeFile(path.join(env.dir, "밖.png"), "밖");
    await env.vault.absorbOutsideChanges();
    expect(await namesOf(env.agent(rules), "업무/가")).toEqual(["업무/가.md"]);
    expect(await namesOf(env.agent(rules), "업무/나")).toEqual(["업무/나.md"]);
    expect(await namesOf(env.owner, "업무/가")).toEqual(["업무/가.md", ...names.map((n) => `업무/비밀/${n}`)].sort());
    // 볼트 바로 위의 파일은 소유자에게도 나오지 않는다
    await env.owner.batch([write("업무/다.md", "![](../../밖.png) ![](/../밖.png) ![[../../밖.png]] <img src='../../밖.png'>")]);
    expect(await namesOf(env.owner, "업무/다")).toEqual(["업무/다.md"]);
  });

  it("숨긴 것이 있을 때와 아예 없을 때의 ZIP 이 바이트까지 같다", async () => {
    const before = await zipOf(env.agent(rules), "업무/과제");
    for (const p of ["업무/비밀", "업무/과제/감춤.md"]) await rm(path.join(env.vault.root, p), { recursive: true });
    await env.vault.absorbOutsideChanges();
    expect(await namesOf(env.owner, "업무/과제")).not.toContain("업무/비밀/급여.png");
    expect(Buffer.compare(before, await zipOf(env.agent(rules), "업무/과제"))).toBe(0);
  });

  it("숨긴 노드는 없는 노드와 같은 오류다. 일부만 보이면 보이는 것만", async () => {
    const agent = env.agent({ ...rules, "업무/비밀/계획": "read" });
    const error = (s: ScopedVault, node: string) =>
      s.exportNode(node).then(
        () => null,
        (e) => [e.code, e.params],
      );
    expect(await error(env.agent(rules), "업무/비밀")).toEqual(["node_missing", { path: "업무/비밀" }]);
    expect(await error(env.agent(rules), "업무/없음")).toEqual(["node_missing", { path: "업무/없음" }]);
    expect(await error(env.owner, "keyring-settings")).toEqual(["node_missing", { path: "keyring-settings" }]);
    expect(await namesOf(agent, "업무/비밀")).toEqual(["업무/비밀/계획.md"]);
  });

  it("위키 목차는 받는 쪽이 볼 수 있는 문서로만 만든 내용이다", async () => {
    await env.owner.createTopic("업무/경제");
    await env.owner.batch([write("업무/경제/wiki/금리.md", "# 금리"), write("업무/경제/wiki/내부.md", "# 내부 자료")]);
    const index = async (s: ScopedVault) =>
      Buffer.from(readZip(await zipOf(s, "업무/경제")).find((f) => f.name === "업무/경제/wiki/index.md")!.data).toString();
    expect(await index(env.owner)).toContain("내부");
    const seen = await index(env.agent({ 업무: "read", "업무/경제/wiki/내부": "hidden" }));
    expect(seen).toContain("금리");
    expect(seen).not.toContain("내부");
  });
});

describe("노드 ZIP: 파일 읽기", { timeout: 20_000 }, () => {
  it("큰 첨부는 조각으로 읽고 내용과 시각이 맞다. 목록을 만든 뒤 사라진 파일은 건너뛴다", async () => {
    const { owner, vault } = env;
    const big = Buffer.alloc(3 * 1024 * 1024 + 5, "가나다");
    await owner.batch([write("W/a.md", "글"), write("W/a/b.md", "글"), { op: "put", path: "W/a/big.bin", data: big }]);
    await utimes(path.join(vault.root, "W/a/big.bin"), new Date(0), new Date("2026-03-01T00:00:00Z"));
    const raw = await vault.openRaw("W/a/big.bin");
    if (raw.data instanceof Uint8Array) throw new Error("큰 파일을 통째로 읽었다");
    const sizes: number[] = [];
    for await (const c of raw.data.read()) sizes.push(c.length);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(256 * 1024);

    const { entries } = await owner.exportNode("W/a");
    await rm(path.join(vault.root, "W/a/b.md"));
    const files = readZip(await collect(zipChunks(entries)));
    expect(files.map((f) => f.name)).toEqual(["W/a.md", "W/a/big.bin"]);
    expect(Buffer.compare(files[1].data, big)).toBe(0);
  });

  it("볼트 밖을 가리키는 심볼릭 링크는 담지 않는다", async () => {
    const { owner, vault, dir } = env;
    await owner.batch([write("W/a.md", "![[밖.txt]]"), write("W/a/b.md", "글")]);
    await writeFile(path.join(dir, "밖.txt"), "비밀");
    await symlink(path.join(dir, "밖.txt"), path.join(vault.root, "W/a/밖.txt"));
    expect(await namesOf(owner, "W/a")).toEqual(["W/a.md", "W/a/b.md"]);
  });
});

describe("GET /api/node/zip", { timeout: 20_000 }, () => {
  const app = () => {
    const config = new ConfigStore(path.join(env.dir, "config", "keyring.json"));
    const backups = new BackupService(env.vault, config, path.join(env.dir, "backups"), () => env.wiki.resync());
    return { config, app: createApp({ ...env, config, admin: { backups } }) };
  };

  it("토큰의 권한으로 묶고, 파일 이름은 노드 이름이다. 로그인이 없으면 401", async () => {
    await env.owner.batch([write("업무/과제 (1).md", "![[a.png]]"), put("업무/a.png"), write("업무/비밀.md", "x")]);
    const { config, app: server } = app();
    const agent = config.issueToken("bot");
    config.setRule("bot", "업무", "read");
    config.setRule("bot", "업무/비밀", "hidden");
    const get = (p: string, token?: string) =>
      server.request(`/api/node/zip?path=${encodeURIComponent(p)}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    const res = await get("업무/과제 (1)", agent);
    expect([res.status, res.headers.get("content-type")]).toEqual([200, "application/zip"]);
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename*=UTF-8''${encodeURIComponent("과제 ")}%281%29.zip`);
    expect(readZip(new Uint8Array(await res.arrayBuffer())).map((f) => f.name)).toEqual(["업무/a.png", "업무/과제 (1).md"]);
    expect(readZip(new Uint8Array(await (await get("업무", agent)).arrayBuffer())).map((f) => f.name)).not.toContain("업무/비밀.md");

    expect((await get("업무/과제 (1)")).status).toBe(401);

    // 화면은 내려받기 전에 HEAD 로 묻는다 — 답만 주고 파일은 열지 않는다
    const opened = vi.spyOn(env.vault, "openRaw");
    const head = async (p: string) =>
      server.request(`/api/node/zip?path=${encodeURIComponent(p)}`, { method: "HEAD", headers: { authorization: `Bearer ${agent}` } });
    expect([(await head("업무/과제 (1)")).status, (await head("업무/비밀")).status]).toEqual([200, 404]);
    await new Promise((r) => setTimeout(r, 50));
    expect(opened).not.toHaveBeenCalled();
    const [hidden, none] = [await get("업무/비밀", agent), await get("업무/없음", agent)];
    expect([hidden.status, none.status]).toEqual([404, 404]);
    expect(JSON.stringify(await hidden.json()).replaceAll("비밀", "없음")).toBe(JSON.stringify(await none.json()));
    expect((await get("../밖", agent)).status).toBe(400);
  });

  it.each([
    ["내용을 보내는 중", 2],
    ["CRC 를 세는 중", 1],
  ])("받는 쪽이 끊으면 연 파일을 닫는다: %s", async (_name, pass) => {
    await env.owner.batch([write("W/a.md", "글"), { op: "put", path: "W/a/big.bin", data: Buffer.alloc(3 * 1024 * 1024) }]);
    const { config, app: server } = app();
    const token = config.issueToken("bot");
    config.setRule("bot", "W", "read");
    const reads: { chunks: number; closed: boolean }[] = [];
    let reached = () => {};
    const started = new Promise<void>((r) => (reached = r));
    const open = env.vault.openRaw.bind(env.vault);
    vi.spyOn(env.vault, "openRaw").mockImplementation(async (...args) => {
      const raw = await open(...args);
      if (raw.data instanceof Uint8Array) return raw;
      const { size, read } = raw.data;
      const watched = async function* () {
        const seen = { chunks: 0, closed: false };
        reads.push(seen);
        try {
          for await (const c of read()) {
            seen.chunks++;
            if (reads.length === pass) reached();
            // 끊는 것이 끼어들 틈
            await new Promise((r) => setTimeout(r, 5));
            yield c;
          }
        } finally {
          seen.closed = true;
        }
      };
      return { ...raw, data: { size, read: watched } };
    });
    const res = await server.request("/api/node/zip?path=W%2Fa", { headers: { authorization: `Bearer ${token}` } });
    const body = res.body!.getReader();
    const drain = (async () => {
      while (!(await body.read()).done);
    })().catch(() => undefined);
    await started;
    await body.cancel();
    await drain;
    expect(reads).toHaveLength(pass);
    const last = reads.at(-1)!;
    expect(last.closed).toBe(true);
    expect(last.chunks).toBeLessThan(6);
  });
});
