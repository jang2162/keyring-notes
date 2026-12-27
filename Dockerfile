# syntax=docker/dockerfile:1.7
# Keyring Notes 이미지. 데이터(볼트·설정·백업)는 모두 /data 볼륨에 둔다.
#
#   docker build -t keyring-notes .
#
# 사내 프록시처럼 TLS를 다시 서명하는 환경에서 빌드할 때는 그 CA를 비밀로 넘긴다(이미지에는 남지 않는다):
#   docker build --secret id=extra_ca,src=/path/to/ca.pem -t keyring-notes .
ARG NODE_IMAGE=node:24-bookworm-slim
ARG RUNTIME_IMAGE=${NODE_IMAGE}

# ── 빌드: 공유 코어·웹(Vite)·서버(TypeScript) ──
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/markdown/package.json packages/markdown/
COPY server/package.json server/
COPY web/package.json web/
COPY app/package.json app/
# pnpm 은 package.json 의 packageManager 버전을 corepack 으로 받는다
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca npm_config_cafile=/run/secrets/extra_ca; fi; \
    corepack enable && pnpm install --frozen-lockfile
COPY packages packages
COPY server server
COPY web web
RUN pnpm build

# ── 실행에 필요한 서버 의존성만 ──
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json packages/core/
COPY packages/markdown/package.json packages/markdown/
COPY server/package.json server/
COPY web/package.json web/
COPY app/package.json app/
# 서버와 그것이 쓰는 워크스페이스 패키지(core)의 실행 의존성만
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca npm_config_cafile=/run/secrets/extra_ca; fi; \
    corepack enable && pnpm install --frozen-lockfile --prod --filter "@keyring-notes/server..."

# ── 실행 ──
FROM ${RUNTIME_IMAGE}
# 변경 이력은 git CLI로 남긴다(기반 이미지에 없을 때만 설치)
RUN command -v git >/dev/null 2>&1 || \
    (apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*)
ENV NODE_ENV=production \
    KEYRING_DATA=/data \
    HOST=0.0.0.0 \
    KEYRING_WEB_DIST=/app/web/dist
WORKDIR /app
# pnpm 은 패키지마다 node_modules 를 두고 루트의 .pnpm 으로 링크한다 — 셋 다 옮긴다
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY packages/core/package.json packages/core/
COPY --from=deps /app/packages/core/node_modules packages/core/node_modules
COPY --from=build /app/packages/core/dist packages/core/dist
COPY packages/markdown/package.json packages/markdown/
COPY --from=deps /app/packages/markdown/node_modules packages/markdown/node_modules
COPY --from=build /app/packages/markdown/dist packages/markdown/dist
COPY server/package.json server/
COPY --from=deps /app/server/node_modules server/node_modules
COPY --from=build /app/server/dist server/dist
COPY server/migrations server/migrations
COPY server/assets server/assets
COPY --from=build /app/web/dist web/dist
COPY examples examples
COPY --chmod=755 docker/keyring /usr/local/bin/keyring
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
# /ready 로 보지 않는다. DB 만 끊겨도 프록시가 노트까지 내린다
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||(process.env.DEPLOYMENT_MODE==='cloud'?3000:8787))+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["keyring", "serve"]
