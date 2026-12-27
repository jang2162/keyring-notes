import { createTestAppLogin, createTestDatabase, createTestPool } from "@sillplate/testing";
import path from "node:path";
import { inject } from "vitest";
import { migrate } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { openOrg, type OrgRuntime } from "../src/org.js";
import { tempDir } from "../test/helpers.js";

export const ORG = "00000000-0000-7000-8000-00000000000a";
export const ROOT = "작업실/봄 워크숍.md";
export const DIR = "작업실/봄 워크숍";
export const KIDS = ["일정", "준비물", "숙소"].map((n) => `${DIR}/${n}.md`);
/** 모양은 맞지만 없는 주소 */
export const NOWHERE = `/s/${"A".repeat(32)}`;
/** 48×48 */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAOklEQVR42u3OQQ0AAAgEoItkNCMZ1RbOBxsBSPW8EiEhISEhISEhISEhISEhISEhISEhISEhISGhOwshbUCm7gmLegAAAABJRU5ErkJggg==",
  "base64",
);

export const NOTES: Record<string, string> = {
  [ROOT]: `---
owner: 비공개-속성
---
%% 비공개-주석 %%
<!-- 비공개-HTML주석 -->
# 안내

올해 워크숍을 준비합니다. [[일정]]과 [[준비물|챙길 것]]을 보세요. [[숙소]]

지난 이야기는 [[작업실/인사/연봉 협상 기록]]과 [[작업실/인사/작년 평가|지난해 평가]]에 있습니다. [[없는 노트]]

![[assets/해안.png]]

![[작업실/인사/연봉 협상 기록]]

\`\`\`widget
type: table
from: 작업실
\`\`\`
`,
  [KIDS[0]!]: "첫날 10시에 모입니다.\n",
  [KIDS[1]!]: "신발과 우산.\n",
  [KIDS[2]!]: "바다 앞 숙소. ![[assets/약도.png]]\n",
  "작업실/인사/연봉 협상 기록.md": "비공개-본문 010-0000-0000\n",
  "작업실/인사/작년 평가.md": "비공개-평가\n",
  "작업실/독서 모임.md": "제목숨김본문\n\n![[assets/해안.png]]\n",
  "작업실/커피.md": "물 온도 92도.\n",
};

export interface Site extends Awaited<ReturnType<typeof makeSite>> {}

/** 마이그레이션한 DB 와 권한이 적은 로그인 */
export async function shareDb() {
  const admin = await createTestDatabase(inject("postgresUrl"));
  await migrate(admin);
  const login = await createTestAppLogin(admin);
  const query = async <T>(sql: string, values: unknown[] = []): Promise<T[]> => {
    const pool = createTestPool({ connectionString: admin });
    try {
      return (await pool.query(sql, values)).rows as T[];
    } finally {
      await pool.end();
    }
  };
  return { admin, url: login.url, query };
}

/** 조직 하나를 여는 것까지 서버와 같은 길로 한다. 다시 열려면 stop 뒤에 start */
export async function makeSite(url: string, { id = ORG, dir, notes = NOTES }: { id?: string; dir?: string; notes?: Record<string, string> } = {}) {
  const temp = dir ? null : await tempDir("keyring-share-");
  const root = dir ?? temp!.dir;
  const paths = {
    vault: path.join(root, "vault"),
    config: path.join(root, "config/keyring.json"),
    backups: path.join(root, "backups"),
    index: path.join(root, "vault/.keyring/index.db"),
    packages: path.join(root, "packages"),
    shares: path.join(root, "shares"),
  };
  const open = (extra: Record<string, string> = {}) =>
    openOrg({
      id,
      paths,
      s3: null,
      env: loadEnv({ DATABASE_URL: url, KEYRING_DATA: root, KEYRING_SCHEDULER: "0", KEYRING_BACKUP_SCHEDULER: "0", KEYRING_UPDATE_URL: "", ...extra }),
      log: () => undefined,
    });

  let org: OrgRuntime = await open();
  let cookie = "";
  const login = () => (cookie = `keyring_session=${org.config.issueSession().value}`);
  org.config.setPassword("correct horse");
  login();

  const request = async (method: string, at: string, body?: unknown, headers: Record<string, string> = { cookie }) => {
    const r = await org.app.request(at.startsWith("/api") ? at : `/api/v1/orgs/default${at}`, {
      method,
      headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    // eslint-disable-next-line typescript/no-explicit-any
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const ok = async (method: string, at: string, body?: unknown) => {
    const r = await request(method, at, body);
    if (r.status >= 300) throw new Error(`${method} ${at}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const get = async (at: string, headers: Record<string, string> = {}) => {
    const r = await org.app.request(at, { headers: { "accept-language": "ko", ...headers } });
    const data = Buffer.from(await r.arrayBuffer());
    return { status: r.status, text: data.toString("utf8"), data, headers: r.headers };
  };
  const hash = async (p: string): Promise<string | null> => (await ok("POST", "/files/states", { paths: [p] })).data[0].hash;
  const write = async (p: string, content: string, headers?: Record<string, string>) =>
    request("PUT", "/files/content", { path: p, content, baseHash: await hash(p) }, headers);
  const put = async (p: string, data: Uint8Array, headers?: Record<string, string>) => {
    const baseHash = await hash(p);
    return request(
      "POST",
      "/files/batch",
      { operations: [{ op: "put", path: p, data: Buffer.from(data).toString("base64"), ...(baseHash ? { baseHash } : {}) }] },
      headers,
    );
  };
  const share = (p: string, notes: string[] = [], o: Record<string, unknown> = {}) =>
    ok("POST", "/shares", { path: p, notes, pinned: false, access: "link", days: null, ...o });
  const change = (s: { id: string; path: string }, o: Record<string, unknown> = {}) =>
    ok("PUT", `/shares/${s.id}`, { path: s.path, notes: [], pinned: false, access: "link", ...o });

  for (const [p, content] of Object.entries(notes)) {
    const r = await write(p, content);
    if (r.status !== 200) throw new Error(`${p}: ${JSON.stringify(r.body)}`);
  }
  if (notes === NOTES) for (const n of ["해안", "약도"]) await put(`작업실/assets/${n}.png`, PNG);

  return {
    root,
    paths,
    get org() {
      return org;
    },
    get cookie() {
      return cookie;
    },
    login,
    request,
    ok,
    get,
    hash,
    write,
    put,
    share,
    change,
    list: async () => (await ok("GET", "/shares")).data,
    remove: async (p: string) => ok("DELETE", "/files/content", { path: p, baseHash: await hash(p) }),
    moveNode: (from: string, to: string) => ok("POST", "/files/move", { node: true, from, to }),
    /** 주소와 그 화면이 가리키는 주소의 상태와 내용. nonce 는 뺀다 */
    crawl: async (address: string): Promise<Record<string, string>> => {
      const out: Record<string, string> = {};
      const todo = [address];
      for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
        if (at in out) continue;
        const r = await get(at);
        out[at] = `${r.status} ${r.text.replace(/ nonce="[^"]+"/g, "")}`;
        for (const [, u] of r.text.matchAll(/(?:href|src)="(\/s\/[^"#]+)/g)) if (!u!.startsWith("/s/_/")) todo.push(u!);
      }
      return out;
    },
    /** 폼으로 비밀번호를 보낸다 */
    enter: async (address: string, password: string): Promise<Response> =>
      org.app.request(address, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "accept-language": "ko" },
        body: new URLSearchParams({ password }).toString(),
      }),
    agent: (name = "helper") => {
      const token = org.config.issueToken(name);
      org.config.setRule(name, "/", "delete");
      return { authorization: `Bearer ${token}` };
    },
    stop: () => org.close(),
    start: async (extra?: Record<string, string>) => {
      org = await open(extra);
      login();
    },
    cleanup: async () => {
      await org.close().catch(() => undefined);
      await temp?.cleanup();
    },
  };
}

/** 닫힌 주소의 응답 전체. 까닭마다 글자 하나라도 다르면 그 까닭이 드러난다 */
export const closedAnswer = (r: { status: number; text: string; headers: Headers }): string =>
  JSON.stringify([r.status, r.text, [...r.headers].filter(([k]) => k !== "date" && k !== "x-request-id").sort()]);
