import { Button, Heading, Text } from "@develma/ui";
import { useEffect, useRef, useState } from "react";
import { approvals, type WaitingApproval } from "./api";
import { ErrorAlert } from "./forms";
import { t } from "./i18n";
import { LogoMark } from "./Logo";
import { errorText } from "./toast";

/** 화면이 뜬 직후의 누르기가 허용이 되지 않게 기다리는 시간 */
const ARM_MS = 1500;

/** 앱의 요청을 허용하거나 거부하는 화면(`/?approve`). 로그인한 뒤에 보인다 */
export function ApprovePage() {
  const [list, setList] = useState<WaitingApproval[] | null>(null);
  const [done, setDone] = useState<"approve" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 허용할 수 있게 된, 그때 보이던 요청들 */
  const [armed, setArmed] = useState("");
  const title = useRef<HTMLDivElement>(null);

  // 저절로 새로 받지 않는다. 누르려는 사이에 다른 요청으로 바뀌면 안 된다
  const load = () => approvals.waiting().then(setList, (e) => setError(errorText(e)));
  useEffect(() => void load(), []);
  const shown = list?.map((r) => r.id).join() ?? "";
  // 보이는 요청이 바뀔 때마다 처음부터 다시 기다린다. 누르던 자리에 다른 요청의 버튼이 올 수 있다
  useEffect(() => {
    // 버튼이 아니라 제목에 초점을 둔다. 로그인하며 누른 Enter 가 이어져도 아무 일이 없다
    title.current?.focus();
    if (shown === "") return;
    const timer = setTimeout(() => setArmed(shown), ARM_MS);
    return () => clearTimeout(timer);
  }, [shown, done]);

  const decide = async (r: WaitingApproval, what: "approve" | "deny") => {
    setBusy(true);
    setError(null);
    try {
      await approvals[what](r.id);
      const left = list!.filter((x) => x.id !== r.id);
      setList(left);
      if (left.length === 0) setDone(what);
    } catch (e) {
      setError(errorText(e));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const heading = done ? t(done === "approve" ? "approve.allowed" : "approve.denied") : list && list.length === 0 ? t("approve.none") : null;
  return (
    <div className="login approve">
      <main>
        <p className="approve-brand">
          <LogoMark size={20} /> Keyring Notes
        </p>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <div ref={title} tabIndex={-1} className="approve-focus">
          {heading && (
            <>
              <Heading level={1} size="title">
                {heading}
              </Heading>
              <Text as="p" color="muted">
                {t(done === "approve" ? "approve.allowedHint" : done ? "approve.deniedHint" : "approve.noneHint")}
              </Text>
            </>
          )}
          {!heading &&
            list?.map((r) => (
              <section key={r.id} aria-label={r.device}>
                <Heading level={1} size="title">
                  {t("approve.title", { device: r.device })}
                </Heading>
                <p className="approve-code">{spaced(r.code)}</p>
                <Text as="p">{t("approve.compare")}</Text>
                <Text as="p" color="muted" size="sm">
                  {t("approve.scope")}
                </Text>
                <div className="approve-actions">
                  <Button color="neutral" disabled={busy} onClick={() => void decide(r, "deny")}>
                    {t("approve.deny")}
                  </Button>
                  <Button disabled={busy || armed !== shown} onClick={() => void decide(r, "approve")}>
                    {t("approve.allow")}
                  </Button>
                </div>
              </section>
            ))}
        </div>
      </main>
    </div>
  );
}

/** 여섯 자리를 셋씩 끊는다. 앱과 같은 모양이다 */
export const spaced = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`;
