#!/usr/bin/env bash
# Emulator smoke test for the Android controller: installs the APK, asserts the WebView renders
# the app's first screen, then asserts the https join link opens the app rather than a browser.
# CI runs it inside reactivecircus/android-emulator-runner (.github/workflows/android-apk.yml);
# locally: ADB=/path/to/adb SERIAL=emulator-5554 bash smoke.sh app-debug.apk
set -euo pipefail

APK="${1:?usage: smoke.sh <apk>}"
PKG=dev.sirbepy.hubbub
OUT="${SMOKE_OUT:-smoke-out}"
mkdir -p "$OUT"

adb() { command "${ADB:-adb}" ${SERIAL:+-s "$SERIAL"} "$@"; }

ui_dump() {
  adb shell uiautomator dump /sdcard/hubbub-ui.xml > /dev/null 2>&1 || true
  adb shell cat /sdcard/hubbub-ui.xml 2> /dev/null || true
}

# The WebView exposes its DOM text through accessibility, so uiautomator sees the page's copy.
wait_for_text() {
  local pattern="$1" timeout="${2:-120}" end=$((SECONDS + ${2:-120}))
  while ((SECONDS < end)); do
    # Captured first: under pipefail, grep -q quitting early can SIGPIPE ui_dump and fail a match.
    local dump
    dump=$(ui_dump)
    if grep -Eq "$pattern" <<< "$dump"; then
      echo "ok: saw \"$pattern\""
      return 0
    fi
    sleep 2
  done
  echo "FAIL: no \"$pattern\" within ${timeout}s. Last UI dump:"
  ui_dump
  return 1
}

shot() {
  adb shell screencap -p /sdcard/hubbub-shot.png
  adb pull /sdcard/hubbub-shot.png "$OUT/$1.png" > /dev/null
}

trap 'shot failure || true' ERR

adb install -r "$APK"
adb shell am start -W -n "$PKG/.MainActivity"

# A fresh install has no profile yet, so the first screen is the guest/Google welcome.
wait_for_text "Continue as guest" 180
shot launch

# A real install verifies hubbub.sirbepy.dev through /.well-known/assetlinks.json, which only lists
# the release certificate. This build may be debug-signed, so approve the domain by hand instead.
adb shell pm set-app-links-user-selection --user 0 --package "$PKG" true hubbub.sirbepy.dev
started=$(adb shell am start -W -a android.intent.action.VIEW -d "'https://hubbub.sirbepy.dev/?room=ABCD'")
echo "$started"
if ! grep -q "Activity: $PKG/" <<< "$started"; then
  echo "FAIL: the join link did not open $PKG"
  exit 1
fi
wait_for_text "Continue as guest" 60
shot deep-link

echo "smoke test passed"
