import { foldPath } from "@keyring-notes/core";

type Level = "hidden" | "read" | "append" | "write" | "delete" | "issue";
/** 목록의 에이전트에서 보는 것 */
interface Agent {
  name: string;
  rules: Record<string, Level>;
  issuedBy?: string | null;
}

/**
 * 서버의 권한 판정(server/src/access.ts)과 같은 규칙으로, 화면에서 누가 쓸 수 있는지 본다. 막는 것은 서버다. 여기는 알리기만 한다.
 * 어긋나지 않는지는 server/test/agentAccess.test.ts 가 견준다
 */
const ORDER: Level[] = ["hidden", "read", "append", "write", "delete", "issue"];
const rank = (l: Level) => ORDER.indexOf(l);
const canWrite = (l: Level) => rank(l) >= rank("append");
const stricter = (a: Level, b: Level): Level => (rank(a) <= rank(b) ? a : b);

const ruleKey = (p: string) => (p === "/" || p === "*" ? "" : p.trim().replace(/\/+$/, "").normalize("NFC"));
const covers = (prefix: string, path: string) => prefix === "" || path === prefix || path.startsWith(`${prefix}/`) || path === `${prefix}.md`;

function pick(rules: [string, Level][], path: string): Level {
  let best: [string, Level] | null = null;
  for (const r of rules) {
    if (!covers(r[0], path)) continue;
    if (!best || r[0].length > best[0].length) best = r;
    else if (r[0].length === best[0].length) best = [r[0], stricter(r[1], best[1])];
  }
  return best ? best[1] : "hidden";
}

export function levelAt(rules: Record<string, Level>, path: string): Level {
  const exact = Object.entries(rules).map(([k, v]): [string, Level] => [ruleKey(k), v]);
  const folded = exact.map(([k, v]): [string, Level] => [foldPath(k), v]);
  return stricter(pick(exact, path.normalize("NFC")), pick(folded, foldPath(path)));
}

/** 그 경로가 이미 승인 대상인가 */
export const isReviewed = (reviewPaths: string[], path: string): boolean => reviewPaths.some((r) => covers(foldPath(ruleKey(r)), foldPath(ruleKey(path))));

/**
 * 이 폴더나 그 아래 어딘가에 승인 없이 쓸 수 있는 에이전트의 이름. 단계는 규칙이 있는 자리에서만 바뀌므로 그 폴더와 아래의 규칙 자리만 보면
 * 된다. 이미 승인 대상인 자리는 뺀다
 */
export function otherWriters(agents: Agent[], path: string, reviewPaths: string[]): string[] {
  const at = ruleKey(path);
  const byName = new Map(agents.map((a) => [a.name, a]));
  return agents
    .filter((a) => {
      const issuer = a.issuedBy ? byName.get(a.issuedBy) : undefined;
      if (a.issuedBy && !issuer) return false;
      const below = [a, ...(issuer ? [issuer] : [])].flatMap((x) => Object.keys(x.rules).map(ruleKey)).filter((k) => k !== at && covers(at, k));
      return [at, ...below].some((p) => !isReviewed(reviewPaths, p || "/") && canWrite(levelAt(a.rules, p)) && (!issuer || canWrite(levelAt(issuer.rules, p))));
    })
    .map((a) => a.name);
}
