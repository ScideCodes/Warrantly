#!/bin/bash
# Runs inside the emulator job. Each step prints PASS/FAIL; screenshots go to out/.
set -u
mkdir -p out
APP=dev.warrantly.app
result() { if [ "$1" = 0 ]; then echo "PASS $2"; else echo "FAIL $2"; FAILED=1; fi; }
FAILED=0
SUITE=${SUITE:-all}
case "$SUITE" in all|documents|accessibility|library|media|preferences|sharing|recovery|lock) ;; *) echo "Unknown suite $SUITE"; exit 1 ;; esac
selected() { [[ "$SUITE" == all || "$SUITE" == "$1" ]]; }
adb install -r -g app.apk || exit 1
adb logcat -c
adb logcat -v time ReactNativeJS:V ReactNative:V AndroidRuntime:E ExpoModulesCore:V expo-share-intent:V ExpoShareIntent:V '*:S' > out/applog.txt 2>&1 &
adb logcat -v time > out/fulllog.txt 2>&1 &
for f in fixture-invoice.pdf fixture-share.pdf fixture-shared.json fixture-stores.json; do adb push "$f" /sdcard/Download/; done
if selected recovery; then adb push fixture-transfer.json /sdcard/Download/ || exit 1; fi
adb push fixture-photo.jpg /sdcard/Pictures/
adb shell content call --uri content://media --method scan_volume --arg external_primary >/dev/null
sleep 5

export MAESTRO_CLI_NO_ANALYTICS=1
flow() {
  local name=$1 status
  (cd out && maestro test --format junit --output "$name.xml" --debug-output "debug-$name" \
    --test-output-dir "tests-$name" "../.maestro/$name.yaml" > "$name.log" 2>&1)
  status=$?
  result "$status" "$name"
  tail -12 "out/$name.log"
  adb exec-out screencap -p > "out/end-$name.png"
  if [[ "$status" != 0 ]]; then
    # Disposable test emulator with synthetic data. Capture visible controls to diagnose stale selectors.
    adb shell uiautomator dump /sdcard/warrantly-state.xml >/dev/null 2>&1 &&
      adb pull /sdcard/warrantly-state.xml "out/$name-state.xml" >/dev/null 2>&1 &&
      python3 - "out/$name-state.xml" <<'PY_DUMP'
import sys, xml.etree.ElementTree as ET
for node in ET.parse(sys.argv[1]).iter('node'):
    labels = [node.get(k) for k in ('resource-id','content-desc','text') if node.get(k)]
    if labels and node.get('password') != 'true':
        print(' '.join(labels)[:150], node.get('bounds'))
PY_DUMP
  fi
}

adb shell mkdir -p /sdcard/Download/WarrantlyExports
if selected documents; then
flow ui-polish
adb pull /sdcard/Download/WarrantlyExports out/exported
python3 - <<'PY'
from pathlib import Path
source = Path('fixture-invoice.pdf').read_bytes()
exports = sorted(Path('out/exported').glob('*.pdf'))
assert [p.name for p in exports] == ['Review kettle (1).pdf', 'Review kettle.pdf'], [p.name for p in exports]
assert source.startswith(b'%PDF-')
assert all(p.read_bytes() == source for p in exports), 'Exported bytes differ from the imported PDF'
PY
result $? "saved-pdfs-match-source"
fi

if selected accessibility; then
adb shell wm size 720x1600
adb shell wm density 320
adb shell settings put system font_scale 1.6
flow ui-polish-large
flow sheet-scroll
adb shell settings put system font_scale 1.0
adb shell wm size reset
adb shell wm density reset
fi

if selected library; then
  flow main
  flow form-source
fi

if selected media; then flow media; fi
if selected preferences; then flow preferences; fi

if selected sharing; then

# Share into Warrantly (#3), the way a person does it: Files app, long-press the PDF, Share, Warrantly.
flow fresh
adb shell am start -n com.google.android.documentsui/com.android.documentsui.files.FilesActivity
sleep 3
flow share
adb pull /sdcard/Download/WarrantlyExports/fixture-share.pdf out/share-roundtrip.pdf && cmp fixture-share.pdf out/share-roundtrip.pdf
result $? "shared-pdf-matches-source"

# App icon shortcuts (#21): published by the app, and the link they use opens the add form.
adb shell dumpsys shortcut | grep -A3 "$APP" | grep -qE "add|scan"; result $? "shortcuts-published"
adb shell dumpsys shortcut | grep -E "shortcutId|Static|$APP" | head -20 > out/shortcuts.txt
flow fresh
adb shell am start -a android.intent.action.VIEW -d "warrantly://warranty/edit" "$APP"
flow shortcut

fi

if selected recovery; then
  flow phone-move
  flow cleanup
fi
if selected lock; then
flow lock

# Fingerprint unlock on a cold start (user report: the prompt closed by itself). Needs a screen PIN and an
# enrolled finger; a background loop touches the emulator sensor so each prompt that stays open gets a finger.
adb shell svc power stayon true
adb shell settings put system screen_off_timeout 1800000
adb shell locksettings set-pin 1111
( while true; do adb -e emu finger touch 1 >/dev/null 2>&1; sleep 1.5; done ) & TOUCH=$!
adb shell am start -a android.settings.FINGERPRINT_ENROLL
flow fp-enroll
adb shell dumpsys fingerprint > out/fingerprint.txt 2>&1
flow fingerprint
kill $TOUCH
fi
adb logcat -d -b crash > out/crash.txt
adb logcat -d > out/logcat.txt
grep "fingerprint prompt closed" out/applog.txt out/logcat.txt 2>/dev/null | head
cp -r ~/.maestro/tests out/maestro-tests 2>/dev/null
find "$HOME/.maestro" -name '*.png' -newer app.apk -not -path '*/out/*' -exec cp {} out/ \; 2>/dev/null
ls -R out | head -80
grep -q "$APP" out/crash.txt; [ $? = 0 ] && { echo "FAIL app crashed (see crash.txt)"; FAILED=1; } || echo "PASS no crashes"
exit $FAILED
