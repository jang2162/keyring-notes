/**
 * 시험에서는 CodeMirror 가 구문을 시간에 쫓기지 않고 파싱하게 한다(vite.config.ts 의 setupFiles).
 *
 * 편집기는 글이 바뀔 때마다 20ms 안에서만 파싱하고 나머지는 나중에 잇는다. 기계가 바쁘면 작은 문서도 그 안에 못 끝나,
 * 블록·표·문단을 못 찾아 시험이 가끔 하나씩 떨어진다. 어디까지 파싱할지(upto)는 그대로 두고,
 * Date.now 를 흉내 낸 시험(예산에 걸린 편집기를 보는 시험)에서는 예산도 그대로 둔다
 */
import { ParseContext } from "@codemirror/language";
import { vi } from "vitest";

type Work = (until: number | (() => boolean), upto?: number) => boolean;
const proto = ParseContext.prototype as unknown as { work: Work };
const work = proto.work;
proto.work = function (until, upto) {
  return work.call(this, typeof until === "number" && !vi.isMockFunction(Date.now) ? () => false : until, upto);
};
