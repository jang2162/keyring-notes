import { useEffect, useRef, useState, type ReactNode } from "react";
import { Minimize2 } from "lucide-react";
import { pushOverlay } from "./backStack";
import type { MoreStatusLine } from "./BottomBar";
import { SAVE_LINE, saveAttention } from "./moreMenu";
import { isDirty, type DocStore } from "./openDocs";
import { keyCapture } from "./shortcuts";
import { t } from "./i18n";
import { tipProps } from "./Tooltip";
import { IconButton } from "./ui";
import { DRAG_REGION } from "./windowChrome";

/**
 * 집중 모드: 사이드바·탭 줄·도구 막대·상태 표시줄·하단 바를 숨기고 노트만 보인다(숨기기는 styles.css 의 .shell.focus-mode).
 * 규칙은 docs/guides/ui.md 「집중 모드」 절. 기억하지 않는다 — 새로 열면 꺼져 있다.
 */

/** Esc 를 먼저 받을 것: 모달·확인 창·메뉴·PDF·그림 보기(dialog), 자동 완성, 찾기 막대, 전체 화면 위젯 */
const ESC_OWNERS =
  ".modal-backdrop, .kmodal-backdrop, .menu, .ask-dialog, [role='dialog'], .cm-tooltip-autocomplete, .find-bar, .kw-fixed, .kw-frame-wrap[popover]";

/** 이 Esc 로 집중 모드를 나갈 수 있는가(누른 순간의 화면으로 본다). 입력칸의 Esc 는 그 칸의 것이다 */
export function escLeavesFocus(e: Pick<KeyboardEvent, "key" | "isComposing" | "keyCode" | "target">, root: ParentNode = document): boolean {
  // Safari 는 한글 조합을 끝내는 키를 isComposing false·keyCode 229 로 보낸다
  if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return false;
  if ((e.target as Element | null)?.closest?.("input, textarea, select")) return false;
  return !root.querySelector(ESC_OWNERS);
}

export interface FocusMode {
  on: boolean;
  toggle(): void;
  leave(): void;
}

/** available: 활성 칸에 노트가 열려 있다. 마지막 탭을 닫으면 나간다 — 홈 화면에서 패널을 되찾을 길이 없어지지 않게 */
export function useFocusMode(available: boolean): FocusMode {
  const [wanted, setWanted] = useState(false);
  const on = wanted && available;
  useEffect(() => {
    if (!available) setWanted(false);
  }, [available]);

  // 뒤로가기(터치)로도 나간다
  useEffect(() => (on ? pushOverlay(() => setWanted(false)) : undefined), [on]);

  useEffect(() => {
    if (!on) return;
    // 위에 뜬 것은 같은 키에 먼저 닫혀 나중에 보면 이미 없다 — 떠 있었는지는 내려가는 길에, 누가 썼는지는 올라오는 길에 본다
    let mine = false;
    const down = (e: KeyboardEvent) => {
      mine = !keyCapture.active && escLeavesFocus(e);
    };
    const up = (e: KeyboardEvent) => {
      if (!mine || e.defaultPrevented) return;
      e.preventDefault();
      setWanted(false);
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keydown", up);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keydown", up);
    };
  }, [on]);

  const api = useRef({ toggle: () => setWanted((v) => !v), leave: () => setWanted(false) }).current;
  return { on, ...api };
}

/** 집중 모드에서도 보일 상태: 저장·오프라인·보낼 변경·동기화. 검토 대기는 글쓰기를 멈출 일이 아니라 뺀다 */
export const focusStatus = (lines: MoreStatusLine[]): MoreStatusLine[] => lines.filter((l) => l.id !== "review-waiting");

/** 지금 보는 노트가 아닌 노트의 저장 문제. more: 같은 처지인 노트가 몇 개 더 있는가 */
export interface OtherSaveIssue {
  path: string;
  state: "conflict" | "failed";
  more: number;
}

/**
 * 다른 칸이나 다른 탭에 있는 노트의 저장 실패·충돌. 평소에는 탭의 점이 알리지만 집중 모드는 탭을 숨긴다.
 * 충돌을 먼저 고른다(상태 표시줄과 같은 우선순위)
 */
export function otherSaveIssue(docs: DocStore, current: string | null): OtherSaveIssue | null {
  const found: Omit<OtherSaveIssue, "more">[] = [];
  for (const [path, e] of Object.entries(docs)) {
    if (path === current) continue;
    const state = saveAttention({
      hasDoc: !e.doc.generated,
      conflict: !!e.conflict || e.save.kind === "conflict",
      saving: e.save.kind === "saving",
      failed: e.save.kind === "error",
      dirty: isDirty(e),
      autosave: true,
    });
    if (state === "conflict" || state === "failed") found.push({ path, state });
  }
  const first = found.find((f) => f.state === "conflict") ?? found[0];
  return first ? { ...first, more: found.length - 1 } : null;
}

interface FocusBarProps {
  status: MoreStatusLine[];
  other?: OtherSaveIssue | null;
  otherName?: ReactNode;
  onOther?: () => void;
  keys?: string;
  onLeave: () => void;
}

/**
 * 집중 모드의 맨 윗줄: 숨긴 상태 표시줄 대신 알아야 할 상태만, 그리고 나가기 단추(터치에는 Esc 가 없다).
 * macOS 앱에서는 신호등 자리이자 창을 끄는 자리다. 글 위에 띄우지 않고 줄을 차지한다 — 본문과 배너를 가리지 않게
 */
export function FocusBar({ status, other, otherName, onOther, keys, onLeave }: FocusBarProps) {
  return (
    <div className="focus-bar" {...DRAG_REGION}>
      <div className="focus-status" role="status">
        {status.map((s) =>
          s.run ? (
            <button key={s.id} type="button" className={`status-item ${s.kind}`} onClick={s.run}>
              {s.text}
            </button>
          ) : (
            <span key={s.id} className={`status-item ${s.kind}`}>
              {s.text}
            </span>
          ),
        )}
        {other && (
          <button
            type="button"
            className={`status-item focus-other ${SAVE_LINE[other.state].kind}`}
            {...tipProps({ label: other.path, side: "bottom" })}
            onClick={onOther}
          >
            <span className="focus-other-name">{otherName}</span>
            <span>{t(SAVE_LINE[other.state].key)}</span>
            {other.more > 0 && <span>{t("focus.moreNotes", { count: other.more })}</span>}
          </button>
        )}
      </div>
      <IconButton icon={Minimize2} label={t("focus.leave")} keys={keys} side="bottom" size={16} onClick={onLeave} />
    </div>
  );
}
