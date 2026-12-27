-- 링크로 공유한 노트의 목록. 고정한 글과 첨부는 조직 폴더의 shares/blobs 에 해시로 있다(server/src/share/files.ts).
-- 중지한 공유는 행을 지운다. 노트의 경로를 필요한 것보다 오래 두지 않는다.
CREATE TABLE public.shares (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL,
  -- 공유한 노트의 지금 경로. 고정한 뒤 노트를 지웠으면 비어 있다(같은 이름의 새 노트와 이어지지 않게)
  root_path text,
  pinned boolean NOT NULL,
  -- 주소의 비밀은 해시만 둔다. 다시 보일 값은 조직 폴더의 키와 id 로 만든다
  token_hash bytea NOT NULL UNIQUE,
  password_hash text,
  -- 비밀번호를 바꾸면 오른다. 입력을 마친 사람의 쿠키가 이 값에 묶인다
  password_rev integer NOT NULL DEFAULT 0,
  expires_at timestamptz,
  state text NOT NULL CHECK (state IN ('open', 'paused')),
  -- 멈춘 까닭: 백업에서 복원함, 서버가 보지 못한 사이에 에이전트가 고침
  reason text CHECK (reason IN ('restored', 'agent')),
  -- 고정한 때의 링크 풀이: 노트 → 적은 대상 → 볼트 경로
  links jsonb,
  created_at timestamptz NOT NULL,
  pinned_at timestamptz,
  CHECK ((state = 'paused') = (reason IS NOT NULL)),
  UNIQUE (org_id, id),
  -- 노트 하나에 공유 하나. 두 노트가 자리를 맞바꿀 수 있어 트랜잭션의 끝에 본다
  UNIQUE (org_id, root_path) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE public.share_items (
  org_id uuid NOT NULL,
  share_id uuid NOT NULL,
  -- 주소에 쓰는 이름. 무작위라 경로를 알려 주지 않는다
  key text NOT NULL,
  -- left: 하위 노트 가운데 사람이 일부러 뺀 것. 나중에 생긴 것과 가르는 데만 쓰고 내보내지 않는다
  kind text NOT NULL CHECK (kind IN ('note', 'file', 'left')),
  path text NOT NULL,
  ord integer NOT NULL,
  -- 고정한 내용의 sha256. 고정하지 않은 공유는 비어 있다
  blob text,
  PRIMARY KEY (share_id, key),
  UNIQUE (share_id, path),
  FOREIGN KEY (org_id, share_id) REFERENCES public.shares (org_id, id) ON DELETE CASCADE
);

SELECT core.enable_tenant_rls('public.shares');
SELECT core.enable_tenant_rls('public.share_items');
