// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { confirmDialog } from "./dialog";

afterEach(() => document.body.replaceChildren());
const ok = () => document.querySelector<HTMLButtonElement>(".ask-dialog button.on")!;

describe("준비를 기다리는 확인 창", () => {
  it.each([
    ["끝나면", () => Promise.resolve()],
    ["실패해도", () => Promise.reject(new Error("끊김"))],
  ])("바로 뜨지만 확인은 %s 누를 수 있다", async (_, settle) => {
    let go = () => undefined as void;
    const answer = confirmDialog("지울까요?", "삭제", { ready: new Promise<void>((r) => (go = r)).then(settle) });
    let answered = false;
    void answer.then(() => (answered = true));
    expect(document.activeElement).toBe(ok());
    ok().click();
    await Promise.resolve();
    expect([answered, ok().getAttribute("aria-disabled")]).toEqual([false, "true"]);
    go();
    await new Promise((r) => setTimeout(r));
    expect(ok().hasAttribute("aria-disabled")).toBe(false);
    ok().click();
    expect(await answer).toBe(true);
  });

  it("기다리는 동안에도 취소할 수 있다", async () => {
    const answer = confirmDialog("지울까요?", "삭제", { ready: new Promise(() => undefined) });
    document.querySelector<HTMLButtonElement>(".ask-dialog button:not(.on)")!.click();
    expect(await answer).toBe(false);
  });
});
