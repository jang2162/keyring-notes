import { pushOverlay } from "./backStack";
import { t } from "./i18n";

/**
 * 앱 안 확인·입력 대화상자. 데스크톱·모바일 WebView(특히 macOS·iOS)는 window.confirm/prompt를
 * 지원하지 않거나 막을 수 있어, 앱에서도 쓰는 화면은 이것을 쓴다.
 */
function open(
  message: string,
  input: { value: string } | null,
  okLabel: string,
  cancelable = true,
  extra: Choice<string>[] = [],
  { ready, danger }: ConfirmOptions = {},
): Promise<string | null> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    const form = document.createElement("form");
    form.className = "modal ask-dialog";
    form.setAttribute("role", "dialog");
    form.setAttribute("aria-modal", "true");
    const text = document.createElement("p");
    text.className = "ask-message";
    text.textContent = message;
    form.append(text);
    let field: HTMLInputElement | null = null;
    if (input) {
      field = document.createElement("input");
      field.value = input.value;
      field.setAttribute("aria-label", message);
      form.append(field);
    }
    const actions = document.createElement("div");
    actions.className = "ask-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = t("common.cancel");
    const ok = document.createElement("button");
    ok.type = "submit";
    ok.className = danger ? "on danger" : "on";
    ok.textContent = okLabel;
    // 덧붙인 단추는 취소 앞(왼쪽)에 둔다. 기본(Enter)은 늘 맨 오른쪽 확인 단추다
    for (const x of extra) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = x.label;
      b.addEventListener("click", () => done(x.value));
      actions.append(b);
    }
    if (cancelable) actions.append(cancel);
    actions.append(ok);
    form.append(actions);
    backdrop.append(form);
    const prevFocus = document.activeElement as HTMLElement | null;
    let offBack = () => {};
    const done = (v: string | null) => {
      offBack();
      backdrop.remove();
      document.removeEventListener("keydown", onKey, true);
      prevFocus?.focus?.();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        done(null);
      }
    };
    // disabled 로 막으면 포커스를 잃는다
    if (ready) {
      ok.setAttribute("aria-disabled", "true");
      const enable = () => ok.removeAttribute("aria-disabled");
      void ready.then(enable, enable);
    }
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (ok.getAttribute("aria-disabled")) return;
      done(field ? field.value : "");
    });
    cancel.addEventListener("click", () => done(null));
    backdrop.addEventListener("mousedown", (e) => e.target === backdrop && done(null));
    document.addEventListener("keydown", onKey, true);
    document.body.append(backdrop);
    // 뒤로가기(터치)는 취소와 같다. 취소가 없는 알림은 확인과 같다
    offBack = pushOverlay(() => done(cancelable ? null : ""));
    if (field) {
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    } else ok.focus();
  });
}

interface Choice<T extends string> {
  value: T;
  label: string;
}

/** 단추를 더 둔 물음: 기본(Enter, 맨 오른쪽) ok, 그 왼쪽에 others 와 취소. 고른 단추의 value, 취소(Esc·바깥 누르기 포함)면 null */
export async function chooseDialog<T extends string>(message: string, ok: Choice<T>, others: Choice<T>[]): Promise<T | null> {
  const v = await open(message, null, ok.label, true, others);
  return v === null ? null : v === "" ? ok.value : (v as T);
}

export interface ConfirmOptions {
  /** 되돌릴 수 없는 일. 마지막 단추를 빨강으로 채운다 */
  danger?: boolean;
  /** 이것이 끝날 때까지 확인을 누를 수 없다. 실패해도 풀리므로 부르는 쪽이 결과를 본다 */
  ready?: Promise<unknown>;
}

/** 확인(true) / 취소(false) */
export async function confirmDialog(message: string, okLabel = t("common.ok"), options: ConfirmOptions = {}): Promise<boolean> {
  return (await open(message, null, okLabel, true, [], options)) !== null;
}

/** 글자 입력. 취소하면 null */
export function promptDialog(message: string, defaultValue = "", okLabel = t("common.ok")): Promise<string | null> {
  return open(message, { value: defaultValue }, okLabel);
}

/** 알림(확인 단추 하나) */
export async function alertDialog(message: string): Promise<void> {
  await open(message, null, t("common.ok"), false);
}
