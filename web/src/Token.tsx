import { Alert, CopyField } from "@develma/ui";
import { t } from "./i18n";

export function Copyable({ value, label, rows }: { value: string; label: string; rows?: number }) {
  return <CopyField value={value} rows={rows} aria-label={label} copyLabel={label} copiedLabel={t("common.copied")} failedLabel={t("common.copyFailed")} />;
}

/** 지금만 볼 수 있는 토큰과, 에이전트에 붙여넣을 설정 */
export function TokenFields({ name, token }: { name: string; token: string }) {
  const url = `${location.origin}/mcp`;
  const snippet = JSON.stringify({ mcpServers: { keyring: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  return (
    <div className="admin-stack">
      <div>
        {t("admin.token.intro", { name })} <strong>{t("admin.token.onlyNow")}</strong> {t("admin.token.pasteNow")}
      </div>
      <Copyable value={token} label={t("admin.token.copy")} />
      <div>{t("admin.token.example")}</div>
      <Copyable value={snippet} rows={snippet.split("\n").length} label={t("admin.token.copyConfig")} />
    </div>
  );
}

export function TokenNotice({ name, token, onClose }: { name: string; token: string; onClose: () => void }) {
  return (
    <Alert color="warn" onClose={onClose} closeLabel={t("common.close")}>
      <TokenFields name={name} token={token} />
    </Alert>
  );
}
