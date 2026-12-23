import { Button, Code, Field, Text, TextInput } from "@develma/ui";
import { useState, type FormEvent } from "react";
import { api, passkeyLogin, passkeySupported } from "./api";
import { ErrorAlert, Password } from "./forms";
import { t } from "./i18n";
import { LogoMark } from "./Logo";
import { errorText } from "./toast";

export function Login({ passwordSet, passkey, onDone }: { passwordSet: boolean; passkey?: boolean; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passwordSet && password !== again) return setMismatch(true);
    setBusy(true);
    setError(null);
    try {
      if (passwordSet) await api.login(password);
      else await api.setup(code, password);
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const withPasskey = async () => {
    setBusy(true);
    setError(null);
    try {
      await passkeyLogin();
      onDone();
    } catch (err) {
      // 사람이 창을 닫은 것(NotAllowedError)은 조용히
      if (!(err instanceof Error && err.name === "NotAllowedError")) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form onSubmit={submit}>
        <h1>
          <LogoMark size={28} /> Keyring Notes
        </h1>
        {passwordSet ? (
          <Field label={t("login.password")}>
            <Password autoFocus data-autofocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        ) : (
          <>
            <Text as="p" color="muted">
              {t("login.firstRun")}
              <br />
              (Docker: <Code>docker compose logs keyring</Code>)
            </Text>
            <Field label={t("login.code")}>
              <TextInput autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
            <Field label={t("login.newPassword")}>
              <Password autoComplete="new-password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Field label={t("login.again")} isInvalid={mismatch} errorMessage={t("login.mismatch")}>
              <Password autoComplete="new-password" minLength={8} value={again} onChange={(e) => (setAgain(e.target.value), setMismatch(false))} />
            </Field>
          </>
        )}
        <Button type="submit" loading={busy} disabled={!password || (!passwordSet && !code)}>
          {busy ? t("login.checking") : passwordSet ? t("login.login") : t("login.setAndStart")}
        </Button>
        {passwordSet && passkey && passkeySupported() && (
          <Button color="neutral" disabled={busy} onClick={() => void withPasskey()}>
            {t("login.passkey")}
          </Button>
        )}
        {error && <ErrorAlert>{error}</ErrorAlert>}
      </form>
    </div>
  );
}
