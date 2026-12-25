type ErrorParams = Record<string, string | number>;

/**
 * 조직의 API 주소. 조직이 하나뿐인 동안 이름은 늘 `default` 다. 로그인(`/api/auth/…`)과 서버의 상태(`/api/admin/status` 등)는 여기 없다.
 * 0.15.1 까지의 서버에는 이 주소가 없다. 버전이 다를 수 있는 서버에 붙는 쪽(기기 동기화, 마켓)은 noSuchRoute 로 알아보고 옛 주소를 쓴다.
 */
export const ORG_API = "/api/v1/orgs/default";

/** 서버의 오류 본문. 새 주소는 `reason`(메시지 키)·`userMessage`, 옛 주소는 `code`(메시지 키)·`message` 다 */
export interface ServerErrorBody {
  error?: string;
  code?: string;
  reason?: string;
  params?: ErrorParams;
  message?: string;
  userMessage?: string;
  currentHash?: string | null;
}

/** 두 모양을 하나로: kind 는 종류, code 는 화면이 번역할 메시지 키(error.<code>) */
export function serverErrorOf(data: ServerErrorBody): { kind?: string; code?: string; params?: ErrorParams; message?: string; currentHash?: string | null } {
  const old = data.error !== undefined || data.message !== undefined;
  return {
    kind: data.error ?? data.code,
    // 새 주소의 code 는 메시지 키가 아니다
    code: data.reason ?? (old || !("status" in data) ? data.code : undefined),
    params: data.params,
    message: data.message ?? data.userMessage,
    currentHash: data.currentHash,
  };
}

/** 그 서버에 주소 자체가 없다. 있는 주소의 「파일 없음」 404 에는 늘 code 가 있다 */
export const noSuchRoute = (status: number, data: ServerErrorBody): boolean => (status === 404 || status === 405) && !data.code;
