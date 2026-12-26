// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { alertDialog, chooseDialog, confirmDialog, promptDialog } from "./dialog";
import { askBox, askButtons, askOk as ok } from "./ui.testkit";

// 시험이 도중에 끝나면(시간 초과) 창이 남아 뒤의 시험이 그 창을 제 것으로 본다. 남은 창은 닫고, 남았다는 것은 그 시험의 실패로 알린다
afterEach(async () => {
  const left = askBox() !== null;
  for (let i = 0; askBox() && i < 5; i++) await act(async () => askButtons()[0]!.click());
  expect([left, askBox()]).toEqual([false, null]);
});

describe("준비를 기다리는 확인 창", () => {
  it.each([
    ["끝나면", () => Promise.resolve()],
    ["실패해도", () => Promise.reject(new Error("끊김"))],
  ])("바로 뜨지만 확인은 %s 누를 수 있다", async (_, settle) => {
    let go = () => undefined as void;
    const ready = new Promise<void>((r) => (go = r)).then(settle);
    const answer = confirmDialog("지울까요?", "삭제", { ready });
    let answered = false;
    void answer.then(() => (answered = true));
    // 되돌릴 수 없는 일일 수 있으므로 첫 포커스는 취소다
    expect(document.activeElement).toBe(askButtons()[0]);
    // 이 시험의 단추를 쥔다. 시간이 넘은 뒤 이어 돌더라도 다음 시험의 창을 누르지 않는다
    const button = ok()!;
    button.click();
    await Promise.resolve();
    expect([answered, button.getAttribute("aria-disabled")]).toEqual([false, "true"]);
    // 타이머로 기다리지 않는다. 느린 컴퓨터에서는 React 가 다시 그리기 전에 타이머가 먼저 온다
    await act(async () => {
      go();
      await ready.catch(() => undefined);
    });
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    button.click();
    expect(await answer).toBe(true);
  });

  it("기다리는 동안에도 취소할 수 있다", async () => {
    const answer = confirmDialog("지울까요?", "삭제", { ready: new Promise(() => undefined) });
    askButtons()[0].click();
    expect(await answer).toBe(false);
  });
});

describe("물음의 답", () => {
  const press = (key: string) => {
    const at = document.activeElement!;
    for (const type of ["keydown", "keyup"]) act(() => void at.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true })));
  };

  it("danger 는 alertdialog 로 묻고, 첫 줄이 제목 나머지가 설명이다", async () => {
    const answer = confirmDialog("지울까요?\n되살릴 수 없습니다.", "삭제", { danger: true });
    expect(askBox()!.getAttribute("role")).toBe("alertdialog");
    expect(askBox()!.querySelector("h2")!.textContent).toBe("지울까요?");
    expect(document.getElementById(askBox()!.getAttribute("aria-describedby")!)!.textContent).toBe("되살릴 수 없습니다.");
    press("Escape");
    expect(await answer).toBe(false);
  });

  it("글자 입력은 있던 글로 시작해 고친 글을 준다", async () => {
    const answer = promptDialog("새 이름", "가");
    const input = askBox()!.querySelector("input")!;
    expect([document.activeElement, input.value]).toEqual([input, "가"]);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "나");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    ok()!.click();
    expect(await answer).toBe("나");
  });

  it.each([
    [true, false],
    [false, true],
  ])("글자 입력에서 danger(%s)면 칸의 Enter 로 답하지 않는다", async (danger, answers) => {
    let got: string | null | undefined;
    const answer = promptDialog("거절할까요?", "", "거절", { danger }).then((v) => (got = v));
    const input = askBox()!.querySelector("input")!;
    // Safari 의 두벌식은 조합 이벤트 없이 보통 Enter 로 온다
    for (const type of ["keydown", "keypress", "keyup"])
      act(() => void input.dispatchEvent(new KeyboardEvent(type, { key: "Enter", keyCode: 13, charCode: 13, bubbles: true, cancelable: true })));
    await act(async () => undefined);
    expect(got === "").toBe(answers);
    if (!answers) {
      expect(askBox()!.getAttribute("role")).toBe("alertdialog");
      ok()!.click();
    }
    await answer;
    expect(got).toBe("");
  });

  it("셋 중 하나: 첫 포커스는 맨 오른쪽이고, 누른 것의 값을 준다. Esc 는 취소다", async () => {
    const ask = () => chooseDialog("저장할까요?", { value: "save", label: "저장" }, [{ value: "drop", label: "버리기" }]);
    let answer = ask();
    expect(document.activeElement).toBe(ok());
    ok()!.click();
    expect(await answer).toBe("save");
    answer = ask();
    askButtons()[0].click();
    expect(await answer).toBe("drop");
    answer = ask();
    press("Escape");
    expect(await answer).toBeNull();
  });

  it("알림에는 단추가 하나뿐이다", async () => {
    const answer = alertDialog("만들었습니다");
    expect(askButtons()).toHaveLength(1);
    ok()!.click();
    await answer;
  });
});
