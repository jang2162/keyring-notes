// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mounted = vi.hoisted(() => [] as { owner: string }[]);
vi.mock("./mount", async (load) => ({
  ...(await load<typeof import("./mount")>()),
  mountKeyringWidget: (_: HTMLElement, opts: { owner: string }) => {
    mounted.push(opts);
    return { destroy: () => undefined, update: () => undefined };
  },
}));

import { Editor, type EditorHandle } from "../Editor";
import { LinkResolver } from "../markdown";
import { PreviewKeyringWidget } from "./PreviewKeyringWidget";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const proto = Range.prototype as { getClientRects?: () => unknown };
const original = proto.getClientRects;
beforeEach(() => {
  mounted.length = 0;
  proto.getClientRects = () => [];
});
afterEach(() => void (proto.getClientRects = original));

const BODY = '{"widget": "keyring/dday@1"}';

/** 연 채로 W/a.md 를 X/b.md 로 옮긴 뒤 위젯이 아는 주인. 주인이 옛 경로면 탭을 닫을 때 그 그림을 비우지 못한다 */
async function ownerAfterMove(draw: (path: string) => React.ReactNode): Promise<string[]> {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(draw("W/a.md")));
  expect(mounted.map((m) => m.owner)).toEqual(["W/a.md"]);
  await act(async () => root.render(draw("X/b.md")));
  const owners = mounted.map((m) => m.owner);
  act(() => root.unmount());
  return owners;
}

it("미리보기 위젯은 다시 붙지 않고 새 경로를 주인으로 안다", async () => {
  const el = document.createElement("div");
  const handle = createRef<EditorHandle>();
  const wrote = () => undefined;
  const draw = (path: string) => (
    <PreviewKeyringWidget el={el} body={BODY} line={1} readOnly={false} history={false} owner={path} note={1} handle={handle} onWrote={wrote} />
  );
  expect(await ownerAfterMove(draw)).toEqual(["X/b.md"]);
});

it("편집 화면 위젯도 다시 붙지 않고 새 경로를 주인으로 안다", async () => {
  const resolver = new LinkResolver([]);
  const handle = createRef<EditorHandle>();
  const draw = (path: string) => (
    <Editor
      handle={handle}
      docKey="1#1"
      initial={`앞\n\n\`\`\`keyring-widget\n${BODY}\n\`\`\`\n\n뒤`}
      live
      renderContext={() => ({ resolver, docPath: path })}
      onChange={() => undefined}
      onSave={() => undefined}
      linkCandidates={() => []}
    />
  );
  expect(await ownerAfterMove(draw)).toEqual(["X/b.md"]);
});
