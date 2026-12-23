import { Text } from "@develma/ui";
import { ErrorAlert } from "./forms";
import { KeyedError, withoutEdited } from "@keyring-notes/core";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "./api";
import { DiffView } from "./DiffView";
import { t } from "./i18n";
import { errorText } from "./toast";

/** own: 그 버전이 바꾼 것(바로 앞 버전과 견줌), now: 지금 내용과 견줌 */
export type RevisionCompare = "own" | "now";

type Previous = { path: string; content: string | null };

/** 자동 저장은 잇단 저장을 한 버전으로 합친다. 이력을 열어 둔 사이 합쳐지면 고른 버전이 사라진다 */
const isGone = (e: unknown) => (e instanceof ApiError ? e.key : e instanceof KeyedError ? e.code : null) === "rev_missing";

/** 이력에서 보는 버전의 변경점. current: 지금 내용(저장 안 한 초안 포함) */
export function RevisionDiff({
  path,
  rev,
  content,
  current,
  compare,
}: {
  path: string;
  rev: string;
  content: string | null;
  current: string;
  compare: RevisionCompare;
}) {
  const [loaded, setLoaded] = useState<{ key: string; previous?: Previous; error?: string } | null>(null);
  const key = `${rev}:${path}`;
  useEffect(() => {
    if (compare !== "own") return;
    let alive = true;
    api.previousRevision(path, rev).then(
      (previous) => alive && setLoaded({ key, previous }),
      (e) => alive && setLoaded({ key, error: isGone(e) ? t("history.versionGone") : errorText(e) }),
    );
    return () => {
      alive = false;
    };
  }, [key, path, rev, compare]);

  if (compare === "now") return <Compared before={content} after={current} />;
  // 다른 버전으로 옮긴 직후에는 앞 버전의 응답이 남아 있다 — 섞어 견주지 않는다
  const now = loaded?.key === key ? loaded : null;
  if (!now)
    return (
      <Text as="p" color="muted">
        {t("common.loading")}
      </Text>
    );
  if (!now.previous) return <ErrorAlert>{now.error}</ErrorAlert>;
  const { previous } = now;
  const note = previous.content === null ? t("history.noPrevious") : previous.path !== path ? t("history.renamedFrom", { path: previous.path }) : null;
  return (
    <>
      {note && (
        <Text as="p" color="muted">
          {note}
        </Text>
      )}
      <Compared before={previous.content} after={content} />
    </>
  );
}

/**
 * 앱이 저장할 때마다 적는 수정 시각(edited)은 빼고 견준다. 사람이 바꾼 것이 아니고, 편집 중인 초안에는 다시 읽을 때까지
 * 그 줄이 없어 지운 것으로 보인다
 */
function Compared({ before, after }: { before: string | null; after: string | null }) {
  const [a, b] = useMemo(() => [withoutEdited(before ?? ""), withoutEdited(after ?? "")], [before, after]);
  if (a === b)
    return (
      <Text as="p" color="muted">
        {t("history.noDiff")}
      </Text>
    );
  return (
    <div className="revision-diff">
      <DiffView before={a} after={b} />
    </div>
  );
}
