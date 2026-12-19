import assert from "node:assert/strict";
import { test } from "node:test";
import { verdict, waitForCi } from "./wait-ci.mjs";

const done = (conclusion) => ({ status: "completed", conclusion, url: "u" });
const running = { status: "in_progress", conclusion: "", url: "u" };

/** 차례로 목록을 주고(마지막 것은 되풀이), 쉴 때마다 시계를 돌린다 */
function run(...lists) {
  let t = 0;
  let calls = 0;
  return waitForCi(() => lists[Math.min(calls++, lists.length - 1)], {
    now: () => t,
    wait: async (ms) => {
      t += ms;
    },
    log: () => {},
  }).then(({ result }) => ({ result, calls, minutes: t / 60_000 }));
}

test("성공만 통과다 — 취소·건너뜀·시간 초과는 실패로 본다", () => {
  assert.equal(verdict([done("success")]), "passed");
  for (const c of ["failure", "cancelled", "skipped", "timed_out", "action_required"]) assert.equal(verdict([done(c)]), "failed", c);
});

test("다시 돌린 실행이 있으면 최신 것만 본다", () => {
  assert.equal(verdict([running, done("success")]), "running");
  assert.equal(verdict([done("success"), done("failure")]), "passed");
});

test("아직 없거나 도는 중이면 끝날 때까지 기다린다", async () => {
  assert.deepEqual(await run([], [running], [done("success")]), { result: "passed", calls: 3, minutes: 40 / 60 });
  assert.equal((await run([running], [done("failure")])).result, "failed");
});

test("실행이 끝내 생기지 않거나 끝나지 않으면 통과로 치지 않는다", async () => {
  const missing = await run([]);
  assert.equal(missing.result, "missing");
  assert.equal(missing.minutes, 3);
  const stuck = await run([running]);
  assert.equal(stuck.result, "running");
  assert.equal(stuck.minutes, 50);
});
