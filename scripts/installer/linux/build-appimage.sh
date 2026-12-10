#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT/apps/codex-plus-manager"
version="$(node -p 'require("./package.json").version')"
test -x "$ROOT/target/release/codex-plus-plus"
# Use the locked Tauri CLI and its WebKitGTK/GStreamer bundler. No new toolchain.
export APPIMAGE_EXTRACT_AND_RUN=1
npm exec -- tauri bundle --bundles appimage --config \
  '{"mainBinaryName":"codex-plus-plus","bundle":{"active":true,"icon":["icons/icon.png"],"linux":{"appimage":{"bundleMediaFramework":true}}}}'
mapfile -t images < <(find "$ROOT/target/release/bundle/appimage" -maxdepth 1 -type f -name '*.AppImage')
test "${#images[@]}" -eq 1
mkdir -p "$ROOT/dist/release"
cp "${images[0]}" "$ROOT/dist/release/CodexPlusPlus-${version}-linux-x86_64.AppImage"
chmod +x "$ROOT/dist/release/CodexPlusPlus-${version}-linux-x86_64.AppImage"
