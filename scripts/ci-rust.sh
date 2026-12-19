#!/usr/bin/env bash
# CI 에서 mise.toml 의 Rust 판·컴포넌트·타깃을 맞추고, 실제로 그 판이 도는지 본다.
# mise 는 rustup 의 툴체인 폴더를 캐시하지 않으므로, 캐시가 맞은 실행에서는 툴체인이 없거나 타깃이 빠진 채일 수 있다.
set -euo pipefail
cd "$(dirname "$0")/.."

want=$(mise current rust)
rustup toolchain install "$want" --profile minimal --component rustfmt,clippy --target aarch64-apple-darwin,x86_64-apple-darwin --no-self-update
# 러너에 미리 깔린 stable 이 아니라 이 판이 돌게 한다(뒤따르는 스텝에도)
export RUSTUP_TOOLCHAIN="$want"
if [ -n "${GITHUB_ENV:-}" ]; then echo "RUSTUP_TOOLCHAIN=$want" >> "$GITHUB_ENV"; fi
got=$(rustc --version)
echo "$got"
case "$got" in
  "rustc $want "*) ;;
  *) echo "::error::rustc 가 mise.toml 의 $want 이 아니다: $got"; exit 1 ;;
esac
