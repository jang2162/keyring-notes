import { Glyph } from "./Glyph";
import { Dialog, Drawer, Heading, IconButton } from "@develma/ui";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { Dialog as AriaDialog, Modal as AriaModal, ModalOverlay } from "react-aria-components";
import { pushOverlay } from "./backStack";
import { confirmDialog } from "./dialog";
import { formatCombo, keyCapture } from "./shortcuts";
import { toast } from "./toast";
import { isTouch } from "./touch";
import { t } from "./i18n";
import { DRAG_REGION, DRAG_SELF } from "./windowChrome";

/**
 * 모달 틀 하나: 설정·그래프·변경 검토·정리 점검·원본 수집·명령 팔레트·단축키가 같이 쓴다.
 * 작은 창(sm·md)과 아래 시트(sheet)는 @develma/ui 의 Dialog·Drawer 다. 큰 창(lg)과 팔레트(palette)는 거기에 없는 틀이라 앱이
 * 그리되, 겹침·포커스 가두기·바깥 가리기는 같은 react-aria 로 한다 — 섞으면 위에 뜬 창이 아래 창에 막힌다.
 *
 * - 닫기 세 가지: 오른쪽 위 X, Esc, 배경 누르기. 닫으면 열기 전 포커스로 돌아간다.
 * - 처음 열 때 포커스는 모달 상자에 둔다. 바로 입력해야 하는 창(명령 팔레트·빠른 열기·원본 수집 URL)만
 *   안의 [data-autofocus] 입력칸에 둔다. 그래서 Esc 한 번에 닫힌다.
 * - 큰 창에서 사람이 직접 들어간 입력칸 안의 Esc는 그 칸이 먼저 쓴다(첫 Esc는 칸에서 나오기, 검색칸은 지우기).
 *   처음 열 때 자동으로 포커스한 칸은 직접 들어간 것이 아니므로 바로 닫는다. 단축키 바꾸는 중(keyCapture)에는 무시.
 * - 닫으면 안 되는 상태는 안의 화면이 useCloseGuard로 알린다:
 *   confirm(토큰을 한 번만 보여 줌·저장 안 한 입력) → "닫을까요?"를 묻고, block(복원·업로드 진행 중) → 닫지 않는다.
 * - 좁은 화면에서는 큰 창과 팔레트가 화면을 가득 채운다(위쪽 머리와 닫기는 늘 보임).
 */
export interface CloseGuard {
  kind: "confirm" | "block";
  reason: string;
}

interface Entry {
  guards: Map<string, CloseGuard>;
  attempt: () => Promise<boolean>;
}

const stack: Entry[] = [];

/** 맨 위 모달을 닫으려 한다(뒤로 가기 등). 지킬 것이 있으면 묻고, 닫았으면 true. 모달이 없으면 true */
export function attemptCloseTopModal(): Promise<boolean> {
  const top = stack.at(-1);
  return top ? top.attempt() : Promise.resolve(true);
}

export function modalOpen(): boolean {
  return stack.length > 0;
}

async function passGuards(guards: Iterable<CloseGuard>): Promise<boolean> {
  const list = [...guards];
  const block = list.find((g) => g.kind === "block");
  if (block) {
    toast(t("modal.blocked", { reason: block.reason }), { kind: "warn" });
    return false;
  }
  const ask = list.filter((g) => g.kind === "confirm");
  if (ask.length === 0) return true;
  return confirmDialog(`${ask.map((g) => g.reason).join("\n")}\n\n${t("modal.confirmClose")}`, t("common.close"), { danger: true });
}

interface ModalControl {
  setGuard: (id: string, guard: CloseGuard | null) => void;
  /** 안의 화면을 바꾸기 전(설정 묶음 바꾸기 등): 지킬 것이 있으면 묻는다 */
  confirmLeave: () => Promise<boolean>;
}

const ModalContext = createContext<ModalControl | null>(null);

/** 이 화면이 열려 있는 동안 모달을 함부로 닫지 않게 한다. null이면 풀기 */
export function useCloseGuard(guard: CloseGuard | null) {
  const ctl = useContext(ModalContext);
  const id = useId();
  const key = guard ? `${guard.kind}:${guard.reason}` : "";
  useEffect(() => {
    if (!ctl) return;
    ctl.setGuard(id, guard);
    return () => ctl.setGuard(id, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctl, id, key]);
}

export function useModalControl(): ModalControl | null {
  return useContext(ModalContext);
}

/** styles.css 의 `@media (max-width: 640px)`: 이 폭 이하에서는 큰 창과 팔레트가 창을 가득 채운다 */
const COMPACT = "(max-width: 640px)";
const compactQuery = () => window.matchMedia?.(COMPACT);
const subscribeCompact = (on: () => void) => {
  const mq = compactQuery();
  mq?.addEventListener("change", on);
  return () => mq?.removeEventListener("change", on);
};
const isCompact = () => compactQuery()?.matches ?? false;
/** 큰 창이 화면을 가득 채우는 폭인가 */
export const useCompact = () => useSyncExternalStore(subscribeCompact, isCompact);

/** 닫기 확인을 거쳐 닫는 길. 뒤로가기(터치)·Esc·배경·X 가 모두 attempt 를 지난다 */
function useModalEntry(onClose: () => void, backClose: boolean) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const entry = useMemo<Entry>(() => {
    const guards: Entry["guards"] = new Map();
    return {
      guards,
      attempt: async () => {
        if (!(await passGuards(guards.values()))) return false;
        closeRef.current();
        return true;
      },
    };
  }, []);

  const control = useMemo<ModalControl>(
    () => ({
      setGuard: (id, g) => {
        if (g) entry.guards.set(id, g);
        else entry.guards.delete(id);
      },
      confirmLeave: () => passGuards(entry.guards.values()),
    }),
    [entry],
  );

  useLayoutEffect(() => {
    stack.push(entry);
    return () => {
      const i = stack.indexOf(entry);
      if (i >= 0) stack.splice(i, 1);
    };
  }, [entry]);

  // 거부되면 표시가 다시 쌓인다
  useLayoutEffect(() => (backClose ? pushOverlay(() => entry.attempt()) : undefined), [entry, backClose]);

  return { entry, control };
}

/**
 * 터치로 연 창에서 첫 그림보다 먼저 입력칸에 포커스하면 Chromium 이 창을 약 0.4초 늦게 그린다(2026-12, Chromium 161 에서 잼).
 * iOS 는 누른 그 자리에서 포커스해야 키보드가 올라오므로 미루지 않는다(-webkit-touch-callout 은 iOS 만 안다)
 */
const focusAfterPaint = () => isTouch() && !CSS.supports?.("-webkit-touch-callout", "none");

/**
 * 처음 포커스할 칸([data-autofocus])으로 보낸다. autoFocus 로 하지 않는다 — 그때는 아래 창이 아직 포커스를 가두고 있어 되가져간다.
 * onAuto: 저절로 포커스가 간 입력칸(없으면 null)
 */
export function FirstFocus({ onAuto }: { onAuto?: (el: HTMLElement | null) => void }) {
  const mark = useRef<HTMLSpanElement>(null);
  const report = useRef(onAuto);
  useEffect(() => {
    const dialog = mark.current?.closest('[role="dialog"]');
    const run = () => {
      dialog?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
      const now = document.activeElement;
      report.current?.(now instanceof HTMLElement && now !== dialog && dialog?.contains(now) ? now : null);
    };
    if (!focusAfterPaint()) return run();
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(run)));
    return () => cancelAnimationFrame(frame);
  }, []);
  return <span ref={mark} hidden />;
}

export function Modal({
  title,
  label,
  onClose,
  size = "lg",
  head,
  nav,
  children,
  footer,
  className,
  bodyClassName,
  maximizable = false,
  escapeFromInputs = false,
  hideHead = false,
  backClose = true,
}: {
  title: ReactNode;
  /** 스크린 리더용 이름(title이 글이 아닐 때) */
  label?: string;
  onClose: () => void;
  /** lg: 큰 창(85%, 최대 1200×860), md: 중간, sm: 작은 확인 창, sheet: 화면 아래에 붙는 시트, palette: 위쪽 목록 */
  size?: "lg" | "md" | "sm" | "sheet" | "palette";
  /** 머리의 제목 옆(탭·도구). 작은 창에서는 본문 맨 위 */
  head?: ReactNode;
  /** 왼쪽 목록(설정 묶음) */
  nav?: ReactNode;
  children: ReactNode;
  /** 작은 창의 아래쪽 단추 줄 */
  footer?: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** 머리에 "크게"(화면 가득) 단추 */
  maximizable?: boolean;
  /** 입력칸 안의 Esc도 바로 닫기(팔레트: 입력칸이 곧 창) */
  escapeFromInputs?: boolean;
  /** 머리 없이(팔레트). 닫기는 Esc·배경 */
  hideHead?: boolean;
  /** 터치에서 뒤로가기로 닫기(backStack.ts). 설정은 자기 주소(#/:settings)로 닫으므로 false */
  backClose?: boolean;
}) {
  const { entry, control } = useModalEntry(onClose, backClose);
  const compact = useCompact();
  const [max, setMax] = useState(false);
  /** 처음 열 때 자동으로 포커스한 입력칸(사람이 직접 들어간 칸이 아니다) */
  const autoFocused = useRef<HTMLElement | null>(null);

  // 포커스가 아무 데도 없으면(위에 뜬 팔레트를 막 닫은 뒤 등) Esc 가 창에 닿지 않는다 — 맨 위 창이 대신 듣는다
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || keyCapture.active || e.target !== document.body) return;
      if (stack.at(-1) !== entry || document.querySelector('[role="menu"], .ask-dialog')) return;
      e.preventDefault();
      void entry.attempt();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [entry]);

  if (size === "sm" || size === "md" || size === "sheet") {
    const shell = {
      isOpen: true,
      isDismissable: true,
      title,
      "aria-label": label,
      closeLabel: t("common.close"),
      // 닫을지는 지킬 것을 보고 정한다. 닫는 일은 부르는 쪽(onClose)이 한다
      onRequestClose: () => (void entry.attempt(), false),
      footer,
      children: (
        <ModalContext.Provider value={control}>
          <div className={`modal-content${className ? ` ${className}` : ""}${bodyClassName ? ` ${bodyClassName}` : ""}`}>
            <FirstFocus />
            {head}
            {children}
          </div>
        </ModalContext.Provider>
      ),
    };
    if (size === "sheet") return <Drawer {...shell} placement="bottom" className="modal-sheet" />;
    return <Dialog {...shell} size={size === "md" ? "xl" : "md"} />;
  }

  /** 창을 가득 채우면 머리줄이 창 맨 위에 닿는다 — 제목 표시줄이 없는 창은 여기서 끈다. 가운데 뜬 모달에서는 끌지 않는다 */
  const fillsWindow = max || compact;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape") return;
    if (keyCapture.active || e.nativeEvent.isComposing) return e.stopPropagation();
    const at = e.target as HTMLElement;
    const typed = !escapeFromInputs && at !== autoFocused.current && at.matches("input, textarea, select, [contenteditable='true']");
    if (!typed || !e.currentTarget.contains(at)) return;
    e.stopPropagation();
    if (at instanceof HTMLInputElement && at.type === "search" && at.value) return; // 검색칸: 브라우저가 지운다
    e.preventDefault();
    e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
  };

  return (
    <ModalOverlay isOpen isDismissable onOpenChange={() => void entry.attempt()} className={`kmodal-backdrop kmodal-${size}${max ? " max" : ""}`}>
      <AriaModal className={`kmodal${className ? ` ${className}` : ""}`}>
        <AriaDialog className="kmodal-box" aria-label={label ?? (typeof title === "string" ? title : undefined)}>
          <ModalContext.Provider value={control}>
            <div className="kmodal-frame" onKeyDown={onKeyDown} {...(hideHead && fillsWindow ? DRAG_SELF : {})}>
              <FirstFocus onAuto={(el) => (autoFocused.current = el)} />
              {!hideHead && (
                <div className="kmodal-head" {...(fillsWindow ? DRAG_REGION : {})}>
                  <Heading level={2} size="title" className="kmodal-title">
                    {title}
                  </Heading>
                  <div className="kmodal-tools">{head}</div>
                  {maximizable && !compact && (
                    <IconButton
                      icon={<Glyph of={max ? Minimize2 : Maximize2} />}
                      label={max ? t("modal.restoreSize") : t("modal.maximize")}
                      aria-pressed={max}
                      onClick={() => setMax((m) => !m)}
                    />
                  )}
                  <IconButton
                    className="kmodal-close"
                    icon={<Glyph of={X} />}
                    label={t("common.close")}
                    shortcut={formatCombo("Escape")}
                    onClick={() => void entry.attempt()}
                  />
                </div>
              )}
              <div className={`kmodal-main${nav ? " with-nav" : ""}`}>
                {nav && <nav className="kmodal-nav">{nav}</nav>}
                <div className={`kmodal-body${bodyClassName ? ` ${bodyClassName}` : ""}`} {...(hideHead && fillsWindow ? DRAG_SELF : {})}>
                  {children}
                </div>
              </div>
            </div>
          </ModalContext.Provider>
        </AriaDialog>
      </AriaModal>
    </ModalOverlay>
  );
}
