import { Button, ConfirmDialog, Dialog, TextInput } from "@develma/ui";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { I18nProvider } from "react-aria-components";
import { pushOverlay } from "./backStack";
import { locale, t } from "./i18n";

/**
 * 앱 안 확인·입력 대화상자. 데스크톱·모바일 WebView(특히 macOS·iOS)는 window.confirm/prompt를
 * 지원하지 않거나 막을 수 있어, 앱에서도 쓰는 화면은 이것을 쓴다.
 *
 * 창은 @develma/ui 의 것이다. React 밖(편집기 명령·동기화)에서도 부르므로 useConfirm 대신 물음마다 뿌리를 하나 세운다.
 */
function ask<T>(render: (done: (v: T) => void) => ReactNode, onBack: T): Promise<T> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    let settled = false;
    const done = (v: T) => {
      if (settled) return;
      settled = true;
      offBack();
      root.unmount();
      host.remove();
      resolve(v);
    };
    // 뒤로가기(터치)는 취소와 같다. 취소가 없는 알림은 확인과 같다
    const offBack = pushOverlay(() => done(onBack));
    flushSync(() => root.render(<I18nProvider locale={locale()}>{render(done)}</I18nProvider>));
  });
}

/** 첫 줄이 물음(제목), 나머지가 설명이다 */
function split(message: string): { title: string; description?: ReactNode } {
  const at = message.indexOf("\n");
  if (at < 0) return { title: message };
  return { title: message.slice(0, at), description: <div className="ask-message">{message.slice(at + 1).trim()}</div> };
}

/** ask-dialog: 확인 창이 떠 있는지 보는 표시(FocusMode·DiagramViewer) */
const Mark = () => <span className="ask-dialog" hidden />;

export interface ConfirmOptions {
  /** 되돌릴 수 없는 일. 마지막 단추를 빨강으로 채운다 */
  danger?: boolean;
  /** 되돌릴 수 있지만 Enter 로 지나치면 안 되는 물음(권한·알림). danger 처럼 취소에서 시작한다 */
  careful?: boolean;
  /** 이것이 끝날 때까지 확인을 누를 수 없다. 실패해도 풀리므로 부르는 쪽이 결과를 본다 */
  ready?: Promise<unknown>;
}

function Confirm({ message, okLabel, danger, ready, done }: ConfirmOptions & { message: string; okLabel: string; done: (ok: boolean) => void }) {
  const [waiting, setWaiting] = useState(!!ready);
  useEffect(() => {
    const enable = () => setWaiting(false);
    void ready?.then(enable, enable);
  }, [ready]);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={() => done(false)}
      {...split(message)}
      tone={danger ? "danger" : "default"}
      confirmLabel={okLabel}
      cancelLabel={t("common.cancel")}
      isConfirmDisabled={waiting}
      onConfirm={() => done(true)}
    >
      <Mark />
    </ConfirmDialog>
  );
}

function Prompt({
  message,
  value,
  okLabel,
  danger,
  done,
}: {
  message: string;
  value: string;
  okLabel: string;
  danger?: boolean;
  done: (v: string | null) => void;
}) {
  const [text, setText] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => input.current?.setSelectionRange(value.length, value.length), [value]);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={() => done(null)}
      {...split(message)}
      tone={danger ? "danger" : "default"}
      confirmLabel={okLabel}
      cancelLabel={t("common.cancel")}
      onConfirm={() => done(input.current?.value ?? text)}
    >
      <Mark />
      <TextInput ref={input} aria-label={message} value={text} onChange={(e) => setText(e.target.value)} />
    </ConfirmDialog>
  );
}

interface Choice<T extends string> {
  value: T;
  label: string;
}

/** 첫 포커스와 Enter 는 맨 오른쪽 단추다 — 고르는 것이 모두 되돌릴 수 있거나(저장) 하나뿐(알림)인 물음에만 쓴다 */
function Choose<T extends string>({
  message,
  ok,
  others,
  cancelable,
  done,
}: {
  message: string;
  ok: Choice<T>;
  others: Choice<T>[];
  cancelable: boolean;
  done: (v: T | null) => void;
}) {
  const last = useRef<HTMLButtonElement>(null);
  useEffect(() => last.current?.focus(), []);
  const { title, description } = split(message);
  return (
    <Dialog
      isOpen
      size="sm"
      title={title}
      showCloseButton={false}
      isDismissable
      onOpenChange={() => done(null)}
      footer={
        <>
          {others.map((o) => (
            <Button key={o.value} color="neutral" onClick={() => done(o.value)}>
              {o.label}
            </Button>
          ))}
          {cancelable && (
            <Button color="neutral" onClick={() => done(null)}>
              {t("common.cancel")}
            </Button>
          )}
          <Button ref={last} onClick={() => done(ok.value)}>
            {ok.label}
          </Button>
        </>
      }
    >
      <Mark />
      {description}
    </Dialog>
  );
}

/** 단추를 더 둔 물음: 기본(Enter, 맨 오른쪽) ok, 그 왼쪽에 others 와 취소. 고른 단추의 value, 취소(Esc 포함)면 null */
export function chooseDialog<T extends string>(message: string, ok: Choice<T>, others: Choice<T>[]): Promise<T | null> {
  return ask<T | null>((done) => <Choose cancelable {...{ message, ok, others, done }} />, null);
}

/** 확인(true) / 취소(false). 그냥 물음은 확인에서 시작해 Enter 가 확인이다. danger·careful 은 취소에서 시작하고 바깥을 눌러도 닫히지 않는다 */
export async function confirmDialog(message: string, okLabel = t("common.ok"), options: ConfirmOptions = {}): Promise<boolean> {
  if (!options.danger && !options.careful && !options.ready) return (await chooseDialog(message, { value: "ok", label: okLabel }, [])) !== null;
  return ask<boolean>((done) => <Confirm {...options} {...{ message, okLabel, done }} />, false);
}

/**
 * 글자 입력. 취소하면 null. 칸의 Enter 가 확인이므로 되돌릴 수 없는 일에는 danger 를 준다 — 그때는 빨간 버튼을 눌러야만 된다.
 * Safari 의 두벌식은 조합 이벤트를 보내지 않아, 한글을 마치려고 누른 Enter 를 확인과 가려낼 수 없다
 */
export function promptDialog(message: string, defaultValue = "", okLabel = t("common.ok"), options: { danger?: boolean } = {}): Promise<string | null> {
  return ask<string | null>((done) => <Prompt value={defaultValue} danger={options.danger} {...{ message, okLabel, done }} />, null);
}

/** 알림(확인 단추 하나) */
export async function alertDialog(message: string): Promise<void> {
  await ask<string | null>((done) => <Choose cancelable={false} others={[]} ok={{ value: "ok", label: t("common.ok") }} {...{ message, done }} />, null);
}
