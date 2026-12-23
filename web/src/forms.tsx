import { Alert, PasswordInput, type PasswordInputProps } from "@develma/ui";
import type { ReactNode } from "react";
import { t } from "./i18n";

/** 여러 화면이 함께 쓰는 폼 조각. 부품의 기본 문구는 한국어라, 문구가 있는 부품은 화면 언어를 넣어 여기서 한 번만 감싼다 */

export function Password(props: Omit<PasswordInputProps, "showLabel" | "hideLabel">) {
  return <PasswordInput showLabel={t("common.showPassword")} hideLabel={t("common.hidePassword")} {...props} />;
}

export interface Note {
  ok: boolean;
  text: ReactNode;
}

/** 방금 한 일의 결과나 화면의 오류. onClose 를 주면 닫을 수 있다 */
export function NoteAlert({ note, action, onClose }: { note: Note; action?: ReactNode; onClose?: () => void }) {
  return (
    <Alert color={note.ok ? "success" : "danger"} live={note.ok ? "polite" : "assertive"} action={action} onClose={onClose} closeLabel={t("common.close")}>
      {note.text}
    </Alert>
  );
}

export function ErrorAlert({ children, action, onClose }: { children: ReactNode; action?: ReactNode; onClose?: () => void }) {
  return <NoteAlert note={{ ok: false, text: children }} action={action} onClose={onClose} />;
}
