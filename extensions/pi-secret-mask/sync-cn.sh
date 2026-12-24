#!/bin/bash
# 从 npm 拉 pi-secret-mask 最新版，覆盖本地源码，再重放中文翻译。
#
#   bash sync-cn.sh            # 升级到 latest 并重放翻译
#   bash sync-cn.sh 0.1.6      # 指定版本
#
# 这份是 fork（真源在 D-Hub/extensions/pi-secret-mask）：@duanz/pi-secret-mask 升级不会碰它；想跟进上游就跑这个脚本。
# 翻译对不上（上游改了那几行）时会列出来，需要人工看一眼。
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
VER="${1:-latest}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "→ 拉取 pi-secret-mask@$VER"
npm pack "pi-secret-mask@$VER" --pack-destination "$WORK" >/dev/null 2>&1
TARBALL=$(ls "$WORK"/pi-secret-mask-*.tgz | head -1)
tar xzf "$TARBALL" -C "$WORK"

echo "→ 备份当前源码"
mkdir -p "$HOME/.pi/agent/pi-secret-mask/.bak"
cp -a "$HERE/extensions/pi-secret-mask.ts" "$HOME/.pi/agent/pi-secret-mask/.bak/pi-secret-mask.ts.bak-$(date +%Y%m%d-%H%M)"

echo "→ 复制上游 src + extensions"
rm -rf "$HERE/src" "$HERE/extensions"
cp -a "$WORK/package/src" "$HERE/src"
cp -a "$WORK/package/extensions" "$HERE/extensions"

echo "→ 重放中文翻译"
set +e
python3 "$HERE/cn-patch.py" "$HERE/extensions/pi-secret-mask.ts"
RC=$?
set -e

echo "→ 校验入口（pi 需要具体文件，不接受目录）"
python3 - "$HERE/package.json" <<'PY2'
import json, sys, pathlib
d = json.loads(pathlib.Path(sys.argv[1]).read_text())
print("   入口:", d["pi"]["extensions"][0])
PY2

if [ "$RC" -ne 0 ]; then
  echo
  echo "⚠️ 有翻译对不上上游，请按上面列出的原文手工确认后更新 cn-patch.py"
else
  echo
  echo "✅ 升级完成，翻译已重放。新开 pi 会话生效。"
fi
