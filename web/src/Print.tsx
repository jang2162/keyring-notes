import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { isTauri } from "@tauri-apps/api/core";
import { PreviewBody, type PaneContext, type RevisionView } from "./DocPane";
import type { EditorHandle } from "./Editor";
import { t } from "./i18n";
import { DocIcon } from "./IconPicker";
import type { DocEntry } from "./openDocs";
import { fitWidth, keepHeadings, keepRows, paperLinks, waitDrawn } from "./printReady";
import { RenderBoundary } from "./RenderBoundary";
import { dismissToast, toast, toastError } from "./toast";

/** 인쇄를 누른 때의 노트. 그 뒤의 편집은 이 인쇄에 들어가지 않는다 */
export interface PrintJob {
  id: number;
  doc: DocEntry["doc"];
  revision: RevisionView | null;
  source: string;
  icon: string | null;
  /** PDF 의 기본 파일 이름이 되는 창 제목 */
  name: string;
}

/** 앱의 모바일 웹뷰에는 인쇄가 없다(wry 의 print 가 iOS·Android 에서 빈 함수다) */
export const canPrint = (): boolean => typeof window.print === "function" && !(isTauri() && /Android|iPhone|iPad/.test(navigator.userAgent));

const NO_EDITOR: { current: EditorHandle | null } = { current: null };

/**
 * 인쇄할 종이. 화면의 미리보기를 그대로 인쇄하지 않고 밝은 색의 사본을 창 뒤에 따로 그린다 — 편집 모드여도 되고,
 * 어두운 테마·접기·문단 집중이 종이에 묻지 않으며, 다 그려질 때까지 화면이 바뀌지 않는다. 규칙은 docs/guides/ui.md 「인쇄」.
 */
export function PrintStage({ job, ctx, onDone }: { job: PrintJob; ctx: PaneContext; onDone: (id: number) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const drawn = useRef("");
  const pending = useRef(0);
  const track = useRef((work: Promise<unknown>) => {
    pending.current++;
    void work.catch(() => {}).finally(() => pending.current--);
  });

  useEffect(() => {
    const html = document.documentElement;
    const title = document.title;
    let alive = true;
    let wait: string | null = null;
    const waiting = setTimeout(() => (wait = toast(t("print.preparing"), { duration: 0 })), 600);
    const quiet = () => {
      clearTimeout(waiting);
      if (wait !== null) dismissToast(wait);
      wait = null;
    };
    const done = () => onDone(job.id);
    const run = async () => {
      const el = stage.current!;
      const all = await waitDrawn(el, {
        pending: () => pending.current,
        reveal: (at) => void (el.scrollTop += at.getBoundingClientRect().top - el.getBoundingClientRect().top - 8),
        alive: () => alive,
      });
      if (!alive) return;
      quiet();
      if (!all) toast(t("print.incomplete"), { kind: "warn", duration: 10000 });
      if (body.current) {
        fitWidth(body.current);
        paperLinks(body.current);
        keepHeadings(body.current);
        keepRows(body.current);
      }
      html.classList.add("printing");
      document.title = job.name;
      await window.print();
      if (!alive) return;
      // 종이는 인쇄 창이 닫힌 뒤에 치운다. 닫힘은 다음 입력으로 안다 — macOS 앱과 iOS Safari 는 창이 떠 있는데도 print() 와
      // afterprint 가 먼저 끝나고, 그때 치우면 여백을 바꿔 다시 그릴 때 빈 종이가 된다
      setTimeout(() => {
        if (!alive) return;
        window.addEventListener("pointerdown", done, true);
        window.addEventListener("keydown", done, true);
      }, 500);
    };
    run().catch((e) => {
      toastError(e);
      if (alive) done();
    });
    return () => {
      alive = false;
      quiet();
      window.removeEventListener("pointerdown", done, true);
      window.removeEventListener("keydown", done, true);
      html.classList.remove("printing");
      document.title = title;
    };
  }, [job, onDone]);

  return createPortal(
    <div className="print-stage" ref={stage} aria-hidden inert>
      <div data-ui-theme="light" className={`print-sheet font-${ctx.prefs.editorFont}`}>
        <h1 className="inline-title static">
          {ctx.prefs.showIcons && <DocIcon icon={job.icon} />}
          {ctx.docLabel(job.doc.path, { plain: true })}
        </h1>
        <RenderBoundary resetKey={job.doc.path} source={job.source}>
          <PreviewBody
            source={job.source}
            doc={job.doc}
            mode="preview"
            revision={job.revision}
            handle={NO_EDITOR}
            ctx={ctx}
            bodyRef={body}
            drawnRef={drawn}
            foldVersion={0}
            onWrote={noop}
            readOnly
            print={track.current}
          />
        </RenderBoundary>
      </div>
    </div>,
    document.body,
  );
}

const noop = () => {};
