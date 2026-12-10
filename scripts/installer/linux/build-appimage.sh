#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT/apps/codex-plus-manager"
version="$(node -p 'require("./package.json").version')"
test -x "$ROOT/target/release/codex-plus-plus"
# Use the locked Tauri CLI and its WebKitGTK/GStreamer bundler. No new toolchain.
export APPIMAGE_EXTRACT_AND_RUN=1
# linuxdeploy excludes these text libraries, but the bundled GTK stack needs them.
system_lib="/usr/lib/$(cc -print-multiarch)"
config="$(node -e '
  const [fribidi, harfbuzz] = process.argv.slice(1);
  process.stdout.write(JSON.stringify({
    mainBinaryName: "codex-plus-plus",
    bundle: { active: true, icon: ["icons/icon.png"], linux: { appimage: {
      bundleMediaFramework: true,
      files: {
        "/usr/lib/libfribidi.so.0": fribidi,
        "/usr/lib/libharfbuzz.so.0": harfbuzz,
      },
    } } },
  }));
' "$(realpath -e "$system_lib/libfribidi.so.0")" "$(realpath -e "$system_lib/libharfbuzz.so.0")")"
npm exec -- tauri bundle --bundles appimage --config "$config"
mapfile -t images < <(find "$ROOT/target/release/bundle/appimage" -maxdepth 1 -type f -name '*.AppImage')
test "${#images[@]}" -eq 1
mkdir -p "$ROOT/dist/release"
cp "${images[0]}" "$ROOT/dist/release/CodexPlusPlus-${version}-linux-x86_64.AppImage"
chmod +x "$ROOT/dist/release/CodexPlusPlus-${version}-linux-x86_64.AppImage"
