// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { setLanguage } from "./i18n";
import { References } from "./Links";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("백링크는 이름 아래에 폴더만 적는다. 맨 위의 노트는 적을 폴더가 없다", async () => {
  setLanguage("ko");
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  const refs = {
    sources: [],
    citedBy: [{ path: "연구/커피/wiki/물.md", title: "물" }],
    linkedBy: [
      { path: "업무/회의/주간.md", title: "주간" },
      { path: "홀로.md", title: "홀로" },
    ],
  };
  await act(async () => root.render(<References refs={refs as never} onOpen={() => undefined} />));
  expect([...box.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["물 연구 › 커피 › wiki", "주간 업무 › 회의", "홀로 "]);
  await act(async () => root.unmount());
  box.remove();
});
