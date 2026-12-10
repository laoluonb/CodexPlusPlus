#!/usr/bin/env bash
set -euo pipefail
# Run inside xvfb-run + dbus-run-session. Only stop the instance started here.
executable="$(realpath "$1")"
state="$(realpath -m "$2")"
mkdir -p "$state"/{home,config,cache,data,runtime}
chmod 700 "$state/runtime"
export HOME="$state/home" XDG_CONFIG_HOME="$state/config" XDG_CACHE_HOME="$state/cache"
export XDG_DATA_HOME="$state/data" XDG_RUNTIME_DIR="$state/runtime"
export CODEX_HOME="$state/home/.codex" CODEX_PLUS_STATE_DIR="$state/state"
export CODEX_PLUS_MANAGER_GUARD_PORT=63122 CODEX_PLUS_LAUNCHER_GUARD_PORT=63123
export LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1
mkdir -p "$CODEX_PLUS_STATE_DIR"
touch "$CODEX_PLUS_STATE_DIR/watcher.disabled"
"$executable" >"$state/application.log" 2>&1 &
application_pid=$!
cleanup() {
    local status=$?
    kill "$application_pid" 2>/dev/null || true
    wait "$application_pid" 2>/dev/null || true
    if (( status )); then
        cat "$state/application.log" >&2
    fi
}
trap cleanup EXIT
window=""
for attempt in $(seq 1 60); do
    kill -0 "$application_pid"
    window="$(xdotool search --onlyvisible --pid "$application_pid" --name 'Codex\+\+' 2>/dev/null | head -n 1 || true)"
    if [ -n "$window" ]; then break; fi
    sleep 1
done
test -n "$window"
sleep 8
kill -0 "$application_pid"
import -window "$window" "$state/window.png"
colors="$(convert "$state/window.png" -format '%k' info:)"
echo "GUI screenshot contains $colors colors"
test "$colors" -gt 50
if grep -E 'symbol lookup error|version .*(GLIBC|GLIBCXX).*not found|error while loading shared libraries' "$state/application.log"; then exit 1; fi
cat /etc/os-release
echo "GUI startup passed: $colors screenshot colors"
