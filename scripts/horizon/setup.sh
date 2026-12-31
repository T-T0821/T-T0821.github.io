#!/usr/bin/env bash
# Horizon 本体（https://github.com/Thysrael/Horizon、MIT）を .horizon/ に用意する。
# 動作を確かめたコミットに固定している。上げるときは COMMIT を変え、.claude/skills/horizon も同じコミットのものに差し替える。
set -euo pipefail
COMMIT=349342f194dffade897b2c4bb584ec83ec7ef4d3
cd "$(dirname "$0")/../.."
command -v uv >/dev/null || { echo "uv が必要です: https://docs.astral.sh/uv/" >&2; exit 1; }
[ -d .horizon/.git ] || git init -q .horizon
if [ "$(git -C .horizon rev-parse -q --verify HEAD || true)" != "$COMMIT" ]; then
  git -C .horizon fetch -q --depth 1 https://github.com/Thysrael/Horizon.git "$COMMIT"
  git -C .horizon checkout -q --detach FETCH_HEAD
fi
uv sync --directory .horizon --locked --quiet
echo "Horizon ${COMMIT:0:7} を .horizon/ に用意しました" >&2
