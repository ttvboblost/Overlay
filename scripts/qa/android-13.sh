#!/usr/bin/env bash
# Disposable CI runner only. No credentials, release keys or production sessions.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
export PATH="$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$PATH"
export ANDROID_SERIAL=emulator-5554
image='system-images;android-33;google_apis;x86_64'
sudo chown "$(id -u)" /dev/kvm
sdkmanager "platforms;android-36" "build-tools;36.0.0" "emulator" "$image" > "$RUNNER_TEMP/install.log"
echo no | avdmanager create avd -f -n studio33 -k "$image" -d pixel_5
emulator -avd studio33 -port 5554 -no-window -no-boot-anim -no-snapshot -gpu swiftshader_indirect -cores 4 -memory 4096 -camera-back emulated -camera-front emulated -noaudio > "$RUNNER_TEMP/avd.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
npm ci --ignore-scripts
node scripts/android/prepare-android.mjs
npx cap sync android
# Only this job replaces the web entry point. Its APK is never uploaded.
assets=android/app/src/main/assets
cp scripts/qa/capture.html "$assets/public/index.html"
node -e 'const fs=require("node:fs"),p="android/app/src/main/assets/capacitor.config.json",c=JSON.parse(fs.readFileSync(p));delete c.server;fs.writeFileSync(p,JSON.stringify(c))'
apk=android/app/build/outputs/apk/debug/app-debug.apk
(cd android && ./gradlew assembleDebug --console=plain)
kill -0 "$pid" || { tail -25 "$RUNNER_TEMP/avd.log"; exit 1; }
timeout 180 adb wait-for-device
timeout 180 bash -c 'until [[ $(adb shell getprop sys.boot_completed | tr -d "\r") == 1 ]]; do sleep 2; done'
adb shell input keyevent 82
# This disposable emulator represents a user who has already acknowledged
# Android's one-time fullscreen tutorial. It is a SystemUI overlay, not an app
# window; letting it steal focus makes rotation assertions nondeterministic.
adb shell settings put secure immersive_mode_confirmations confirmed
test "$(adb shell settings get secure immersive_mode_confirmations | tr -d '\r')" = confirmed
adb shell getprop ro.build.version.sdk | grep -w 33
app=com.boblost.studio
adb install "$apk"
adb shell run-as "$app" touch bls-marker
adb shell pm grant "$app" android.permission.CAMERA
adb shell pm grant "$app" android.permission.RECORD_AUDIO
start(){
  adb logcat -c
  adb shell am start -W -n "$app/.MainActivity"
  for attempt in {1..40}; do
    log=$(adb logcat -d | grep -E 'BLS_(TRACK|CAPTURE)_' || true)
    if grep -q 'BLS_CAPTURE_OK' <<<"$log"; then echo "$log"; return 0; fi
    if grep -q 'BLS_CAPTURE_FAILED' <<<"$log"; then break; fi
    sleep 2
  done
  adb logcat -d | grep -E 'BLS_|FATAL EXCEPTION|AndroidRuntime|Permission denied' | tail -25 || true
  return 1
}
start
adb shell input keyevent KEYCODE_HOME
adb shell am start -W -n "$app/.MainActivity"
adb shell pm revoke "$app" android.permission.RECORD_AUDIO
adb shell pm revoke "$app" android.permission.CAMERA
adb shell am get-current-user
adb shell dumpsys package "$app" | grep -E 'User [0-9]+:|android.permission.(CAMERA|RECORD_AUDIO): granted=' || true
python3 scripts/android/device-check.py "$RUNNER_TEMP/denied.csv"
adb shell pm grant "$app" android.permission.CAMERA
adb shell pm grant "$app" android.permission.RECORD_AUDIO
BLS_VERSION_CODE=2 BLS_VERSION_NAME=1.0.1 BLS_PREVIOUS_VERSION_CODE=1 node scripts/android/prepare-android.mjs
(cd android && ./gradlew assembleDebug --console=plain)
adb install -r "$apk"
adb shell run-as "$app" ls bls-marker
start
adb shell dumpsys package "$app" | grep -E 'User [0-9]+:|android.permission.(CAMERA|RECORD_AUDIO): granted=' || true
python3 scripts/android/device-check.py "$RUNNER_TEMP/granted.csv"
python3 - "$RUNNER_TEMP" <<'PY'
import csv,sys,pathlib
for state,version,value in [('denied','1','false'),('granted','2','true')]:
    with open(pathlib.Path(sys.argv[1])/(state+'.csv')) as f:
        row=next(csv.DictReader(f))
        print(row)
        assert row['versao']==version and row['microfone']==row['camera']==value
PY

# Actual Android insets, not just a browser CSS viewport. Camera/mic have
# already been tested; use a passive fixture here so rotation cannot reopen them.
printf '%s\n' '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Studio fullscreen QA</title><p>Fullscreen fixture</p>' > "$assets/public/index.html"
mkdir -p android/app/src/androidTest/assets
# Use a synthetic local recording, without accounts or network media.
if ! command -v ffmpeg >/dev/null; then
  sudo apt-get update && sudo apt-get install -y ffmpeg
fi
# Two visible white flashes and simultaneous 880Hz test pulses at exact
# source timestamps (1.5s and 3s). Synthetic cue, no user footage.
ffmpeg -nostdin -v error -f lavfi -i testsrc2=size=320x180:rate=24 \
  -f lavfi -i "aevalsrc=0.7*sin(2*PI*880*t)*(between(t\,1.5\,1.65)+between(t\,3\,3.15)):s=48000" \
  -vf "drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(t,1.5,1.65)+between(t,3,3.15)'" \
  -t 5 -c:v libx264 -g 24 -pix_fmt yuv420p -c:a aac -movflags +faststart android/app/src/androidTest/assets/editor-input.mp4
ffmpeg -nostdin -v error -f lavfi -i testsrc2=size=160x90:rate=2 -t 918.36 -c:v libx264 -preset ultrafast -g 2 -pix_fmt yuv420p -an -movflags +faststart android/app/src/androidTest/assets/editor-long.mp4
# Two synthetic sources with distinct colors and non-musical tones.
ffmpeg -nostdin -v error -f lavfi -i color=red:size=320x180:rate=25 -f lavfi -i sine=frequency=440:sample_rate=48000 -t 2 -c:v libx264 -pix_fmt yuv420p -c:a aac android/app/src/androidTest/assets/editor-red.mp4
ffmpeg -nostdin -v error -f lavfi -i color=blue:size=320x180:rate=25 -f lavfi -i sine=frequency=880:sample_rate=48000 -t 2 -c:v libx264 -pix_fmt yuv420p -c:a aac android/app/src/androidTest/assets/editor-blue.mp4
(cd android && ./gradlew assembleDebug assembleDebugAndroidTest --console=plain)
adb shell am force-stop "$app"
adb install -r "$apk"
adb install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb logcat -c
if ! adb shell am instrument -w -r -e class com.boblost.studio.StudioImmersiveTest "$app.test/androidx.test.runner.AndroidJUnitRunner" | tee "$RUNNER_TEMP/immersive-test.log" ||
   ! grep -q 'OK (1 test)' "$RUNNER_TEMP/immersive-test.log"; then
  adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp|ImmersiveModeConfirmation" | tail -25 || true
  adb logcat -d -b crash -t 200 || true
  adb logcat -d -s AndroidRuntime ActivityManager ActivityTaskManager | tail -90 || true
  exit 1
fi

adb shell am force-stop "$app"
adb logcat -c
if ! adb shell am instrument -w -r -e class com.boblost.studio.EditorExportTest "$app.test/androidx.test.runner.AndroidJUnitRunner" | tee "$RUNNER_TEMP/editor-test.log" ||
   ! grep -q 'OK (5 tests)' "$RUNNER_TEMP/editor-test.log"; then
  adb logcat -d -b crash -t 100 || true
  adb logcat -d -s AndroidRuntime TransformerImpl Transformer MediaCodec | tail -80 || true
  exit 1
fi
adb exec-out run-as "$app" cat cache/editor-transition.mp4 > "$RUNNER_TEMP/editor-transition.mp4"
python3 scripts/qa/editor-transition-audio.py "$RUNNER_TEMP/editor-transition.mp4"
adb exec-out run-as "$app" cat cache/editor-mix.mp4 > "$RUNNER_TEMP/editor-mix.mp4"
python3 scripts/qa/editor-manual-audio.py "$RUNNER_TEMP/editor-mix.mp4" android/app/src/androidTest/assets/editor-red.mp4 android/app/src/androidTest/assets/editor-blue.mp4
adb exec-out run-as "$app" cat cache/editor-output.mp4 > "$RUNNER_TEMP/editor-output.mp4"
ffmpeg -nostdin -v error -xerror -i "$RUNNER_TEMP/editor-output.mp4" -map 0:v:0 -map 0:a:0 -f null -
adb exec-out run-as "$app" cat cache/editor-speed.mp4 > "$RUNNER_TEMP/editor-speed.mp4"
python3 scripts/qa/editor-sync.py "$RUNNER_TEMP/editor-output.mp4" 0.5 2.0
python3 scripts/qa/editor-sync.py "$RUNNER_TEMP/editor-speed.mp4" 0.25 1.25
adb exec-out run-as "$app" cat cache/editor-multitrack.mp4 > "$RUNNER_TEMP/editor-multitrack.mp4"
ffmpeg -nostdin -v error -xerror -i "$RUNNER_TEMP/editor-multitrack.mp4" -map 0:v:0 -map 0:a:0 -f null -
for orientation in portrait landscape; do
  adb exec-out run-as "$app" cat "cache/editor-nle-$orientation.png" > "$RUNNER_TEMP/editor-nle-$orientation.png"
  test -s "$RUNNER_TEMP/editor-nle-$orientation.png"
done

# The official Twitch embed needs a real child window in the Android WebView.
# No credentials or real provider are involved; check native touch and isolation.
adb shell am force-stop "$app"
adb shell am instrument -w -r -e class com.boblost.studio.StudioTwitchPopupTest "$app.test/androidx.test.runner.AndroidJUnitRunner" | tee "$RUNNER_TEMP/twitch-popup-test.log"
grep -q 'OK (1 test)' "$RUNNER_TEMP/twitch-popup-test.log"
