#!/usr/bin/env node
// 릴리스할 커밋의 ci 가 통과했는지 본다. 도는 중이면 끝날 때까지 기다리고, 실패했거나 실행이 없으면 exit 1.
//   node scripts/wait-ci.mjs <커밋>
// 릴리스 워크플로의 plan 잡이 부른다(그 워크플로는 시험을 돌리지 않는다). gh 와 GH_TOKEN(actions: read)이 필요하다.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const POLL_MS = 20_000;
/** ci 실행이 생기기를 기다리는 시간. main 과 태그를 잇달아 밀면 태그 쪽이 먼저 시작할 수 있다 */
const APPEAR_MS = 3 * 60_000;
/** ci.yml 의 가장 긴 잡 제한(45분)보다 길고 plan 잡의 timeout-minutes 보다 짧게 둔다 */
const FINISH_MS = 50 * 60_000;

/** 실행 목록(gh run list 의 최신순) → 결론. 다시 돌린 것이 있으면 최신 실행만 본다 */
export function verdict(runs) {
  const run = runs[0];
  if (!run) return "missing";
  if (run.status !== "completed") return "running";
  return run.conclusion === "success" ? "passed" : "failed";
}

/** list: 지금의 실행 목록을 준다. 시간과 쉬기는 시험에서 갈아 끼운다 */
export async function waitForCi(list, { now = Date.now, wait = sleep, log = console.log } = {}) {
  const start = now();
  for (;;) {
    const runs = await list();
    const v = verdict(runs);
    if (v === "passed" || v === "failed") return { result: v, run: runs[0] };
    if (now() - start >= (v === "missing" ? APPEAR_MS : FINISH_MS)) return { result: v, run: runs[0] };
    log(v === "missing" ? "ci 실행을 기다린다" : `ci 가 도는 중이다: ${runs[0].url}`);
    await wait(POLL_MS);
  }
}

const listRuns = (sha) =>
  JSON.parse(
    execFileSync("gh", ["run", "list", "--workflow", "ci.yml", "--branch", "main", "--event", "push", "--commit", sha, "--json", "status,conclusion,url"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }),
  );

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sha = process.argv[2];
  if (!sha) {
    console.error("쓰는 법: node scripts/wait-ci.mjs <커밋>");
    process.exit(2);
  }
  const { result, run } = await waitForCi(() => listRuns(sha));
  if (result !== "passed") {
    const why = {
      failed: `이 커밋의 ci 가 통과하지 못했다(${run?.conclusion}): ${run?.url}`,
      running: `ci 가 제한 시간 안에 끝나지 않았다: ${run?.url}`,
      missing: `이 커밋의 ci 실행이 없다: ${sha}`,
    }[result];
    console.log(`::error::${why}`);
    process.exit(1);
  }
  console.log(`ci 통과: ${run.url}`);
}
