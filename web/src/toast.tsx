import { createToaster, ToastRegion } from "@develma/ui";
import type { ReactNode } from "react";
import { ApiError } from "./api";
import { t } from "./i18n";
import { KeyedError } from "@keyring-notes/core";

/**
 * 토스트: 금방 끝나는 결과(저장 실패·이동 완료·링크 N곳 고침)를 잠깐 보인다. 띄우는 자리는 App.tsx 의 Toasts 다.
 * 오래 가는 상태는 상태 표시줄, 문서 자체 상태(충돌·과거 버전)는 배너로.
 */
export type ToastKind = "info" | "success" | "error" | "warn";

export interface ToastAction {
  label: string;
  run: () => void;
}

/** 기본 토스터는 닫을 때 View Transition 을 써서 그동안 화면 전체가 멈추고 눌리지 않는다. 편집 중에 저절로 닫히므로 쓰지 않는다 */
const uiToast = createToaster({ wrapUpdate: (update) => update() });

const COLOR = { info: undefined, success: "success", error: "danger", warn: "warn" } as const;

export function dismissToast(id: string) {
  uiToast.close(id);
}

/**
 * detail: 제목 아래에 붙일 설명. duration: ms, 0이면 닫을 때까지. 오류는 늘 닫을 때까지 남는다(@develma/ui 의 규칙).
 * 같은 글이 이미 떠 있으면 하나만 둔다
 */
export function toast(message: string, opts: { kind?: ToastKind; action?: ToastAction; duration?: number; detail?: ReactNode } = {}): string {
  const { kind = "info", action, detail } = opts;
  const duration = opts.duration ?? (action ? 7000 : 4000);
  const id: string = uiToast(
    {
      id: message,
      title: message,
      description: detail,
      color: COLOR[kind],
      action: action && {
        label: action.label,
        onPress: () => {
          dismissToast(id);
          action.run();
        },
      },
    },
    { timeout: duration || undefined },
  );
  return id;
}

/**
 * 오류를 사람이 읽을 글로: 서버 오류는 코드(code)와 끼워 넣을 값(params)을 보내므로 화면 언어로 번역한다.
 * 코드가 없는 오류(오래된 서버·네트워크 오류)는 받은 글을 그대로 보인다.
 */
export function errorText(e: unknown): string {
  if (e instanceof KeyedError) return t(`error.${e.code}`, e.params);
  if (e instanceof ApiError && e.key) {
    const msg = t(`error.${e.key}`, e.params);
    if (msg !== `error.${e.key}`) return msg;
  }
  if (e instanceof TypeError) return t("error.network");
  return e instanceof Error ? e.message : String(e);
}

/** 오류를 토스트로 */
export function toastError(e: unknown) {
  toast(errorText(e), { kind: "error" });
}

/** 앱에 하나만 둔다 */
export function Toasts() {
  return <ToastRegion queue={uiToast.queue} className="app-toasts" closeLabel={t("common.close")} aria-label={t("common.notifications")} />;
}

/** 시험용: 모두 닫는다 */
export const clearToasts = () => uiToast.clear();
