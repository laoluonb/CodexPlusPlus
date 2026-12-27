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
# Use the host's display libraries so its EGL/Mesa drivers load compatible versions.
mapfile -t appdirs < <(find "$ROOT/target/release/bundle/appimage" -maxdepth 1 -type d -name '*.AppDir')
test "${#appdirs[@]}" -eq 1
appdir="${appdirs[0]}"
mkdir -p "$ROOT/work" "$ROOT/dist/release"
repack="$(mktemp -d "$ROOT/work/appimage-repack.XXXXXX")"
mkdir "$repack/bundled-display-libs"
find "$appdir/usr/lib" -maxdepth 1 \( -name 'libwayland*.so*' -o -name 'libxcb*.so*' \) \
    -exec mv -t "$repack/bundled-display-libs" -- {} +
# The AppImage runtime accepts zstd or zlib; use zstd for the new filesystem.
mksquashfs "$appdir" "$repack/filesystem.squashfs" -noappend -all-root -no-xattrs -comp zstd
offset="$("${images[0]}" --appimage-offset)"
[[ "$offset" =~ ^[1-9][0-9]*$ ]]
output="$ROOT/dist/release/CodexPlusPlus-${version}-linux-x86_64.AppImage"
head -c "$offset" "${images[0]}" > "$output"
cat "$repack/filesystem.squashfs" >> "$output"
chmod +x "$output"
