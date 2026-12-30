#!/usr/bin/env bash
# Disposable emulator only. No account is configured and no Google request is made.
set -euo pipefail
app=dev.warrantly.app
adb install -r -g app.apk
adb logcat -c
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
check_locked() {
  local scenario="$1"
  sleep 3
  for i in {1..10}; do
    adb shell rm -f /sdcard/owner-screen.xml
    if adb shell uiautomator dump /sdcard/owner-screen.xml >/dev/null 2>&1 &&
       adb exec-out cat /sdcard/owner-screen.xml > screen.xml; then
      if grep -Eq 'welcome-scan|welcome-continue|save-ticket|ticket-filter|wipe-device|tab-settings' screen.xml; then
        echo "FAIL: an app screen opened during $scenario"
        exit 1
      fi
      if grep -Eq 'owner-signin|Sign in with Google|Activate Warrantly' screen.xml && grep -q "$app" screen.xml; then
        echo "PASS: activation required for $scenario"
        return
      fi
    fi
    sleep 1
  done
  echo "FAIL: activation unavailable during $scenario"
  cat screen.xml || true
  adb logcat -d -t 100 ReactNativeJS:V AndroidRuntime:E '*:S'
  exit 1
}
adb shell am start -W -n "$app/.MainActivity"
check_locked 'ordinary cold launch'
adb shell am start -W -a android.intent.action.VIEW -d warrantly://warranty/edit "$app"
check_locked 'warm edit link'
adb shell am force-stop "$app"
adb shell am start -W -a android.intent.action.VIEW -d warrantly://settings "$app"
check_locked 'settings link after restart'
adb shell am force-stop "$app"
adb shell am start -W -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT SyntheticReceipt "$app"
check_locked 'inbound receipt before activation'
