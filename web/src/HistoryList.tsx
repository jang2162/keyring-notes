import { List, ListItem, Text } from "@develma/ui";
import { VAULT_LANGS, vaultText } from "@keyring-notes/core";
import { useMemo } from "react";
import type { CommitInfo } from "./api";
import { fmtDate, t } from "./i18n";

/** 노트를 고친 것 말고 무엇을 한 버전인가. 커밋 메시지는 볼트 언어로 남아 있어 화면의 언어와 다를 수 있다 */
function what(message: string): string | null {
  for (const lang of VAULT_LANGS) {
    const T = vaultText(lang).commit;
    if (message.startsWith(T.modify(""))) return null;
    if (message.startsWith(T.create(""))) return t("history.created");
    if (message.startsWith(T.append(""))) return t("history.appended");
  }
  return message;
}

/** 버전을 만든 사람과 한 일. 서버가 스스로 남긴 것(system)은 메시지가 설명이다 */
function line(c: CommitInfo): string {
  if (c.author === "system") return c.message;
  return [authorName(c.author), what(c.message)].filter(Boolean).join(" · ");
}

/** 소유자의 이름은 늘 me 로 남는다 */
export const authorName = (author: string): string => (author === "me" ? t("history.me") : author);

const dayOf = (ms: number) => new Date(ms).toDateString();
function dayLabel(ms: number): string {
  if (dayOf(ms) === dayOf(Date.now())) return t("history.today");
  const year = new Date(ms).getFullYear() === new Date().getFullYear() ? {} : ({ year: "numeric" } as const);
  return t("history.day", { date: fmtDate(ms, { month: "long", day: "numeric", ...year }), weekday: fmtDate(ms, { weekday: "short" }) });
}

/** 노트의 버전. 날마다 묶고 시각으로 고른다 */
export function HistoryList({ commits, current, onPick }: { commits: CommitInfo[]; current: string | undefined; onPick: (c: CommitInfo) => void }) {
  const days = useMemo(() => {
    const out: { at: number; commits: CommitInfo[] }[] = [];
    for (const c of commits) {
      const at = Date.parse(c.date);
      const last = out.at(-1);
      if (last && dayOf(last.at) === dayOf(at)) last.commits.push(c);
      else out.push({ at, commits: [c] });
    }
    return out;
  }, [commits]);
  if (days.length === 0) return <Text color="muted">{t("history.none")}</Text>;
  return (
    <div className="history-days">
      {days.map((d) => (
        <section key={d.commits[0]!.rev} aria-label={dayLabel(d.at)}>
          <Text as="p" size="sm" color="muted" className="history-day">
            {dayLabel(d.at)}
          </Text>
          <List as="ol" size="sm" wrap className="history-list" aria-label={`${dayLabel(d.at)} ${t("history.versions")}`}>
            {d.commits.map((c) => (
              <ListItem
                key={c.rev}
                isCurrent={current === c.rev ? "true" : undefined}
                title={fmtDate(c.date, { hour: "numeric", minute: "2-digit" })}
                onClick={() => onPick(c)}
              >
                {line(c)}
              </ListItem>
            ))}
          </List>
        </section>
      ))}
    </div>
  );
}
