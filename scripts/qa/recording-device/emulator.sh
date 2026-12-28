#!/usr/bin/env bash
set -euo pipefail
# The APK never leaves this disposable runner.
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
export PATH="$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$PATH"
export ANDROID_SERIAL=emulator-5554
image='system-images;android-33;google_apis;x86_64'
sudo chown "$(id -u)" /dev/kvm
sdkmanager "platforms;android-36" "build-tools;36.0.0" "emulator" "$image"
echo no | avdmanager create avd -f -n studio-rec-33 -k "$image" -d pixel_5
emulator -avd studio-rec-33 -port 5554 -no-window -no-boot-anim -no-snapshot -gpu swiftshader_indirect -cores 4 -memory 4096 -camera-back emulated -camera-front emulated -noaudio > "$RUNNER_TEMP/studio-rec-emulator.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
npm ci --ignore-scripts
node scripts/android/prepare-android.mjs
node scripts/qa/recording-device/prepare.mjs
npx --no-install cap sync android
(cd android && ./gradlew --no-daemon :app:assembleDebug :app:assembleDebugAndroidTest)
apk=android/app/build/outputs/apk/debug/app-debug.apk
test_apk=android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
app=com.boblost.studio.recordingqa
"$ANDROID_HOME/build-tools/36.0.0/aapt" dump badging "$apk" > "$RUNNER_TEMP/studio-rec-badging.txt"
grep -Fq "package: name='$app'" "$RUNNER_TEMP/studio-rec-badging.txt"
if grep -Fq "android.permission.INTERNET" "$RUNNER_TEMP/studio-rec-badging.txt"; then exit 1; fi
kill -0 "$pid" || { tail -25 "$RUNNER_TEMP/studio-rec-emulator.log"; exit 1; }
timeout 180 adb wait-for-device
timeout 180 bash -c 'until [[ $(adb shell getprop sys.boot_completed | tr -d "\r") == 1 ]]; do sleep 2; done'
adb shell input keyevent 82
adb install "$apk"
adb install "$test_apk"
adb shell pm grant "$app" android.permission.CAMERA
adb shell pm grant "$app" android.permission.RECORD_AUDIO
adb shell pm grant "$app" android.permission.POST_NOTIFICATIONS
trap 'adb logcat -d -v brief -s BLSRecorderQA MPEG4Writer MediaMuxer MicrophoneManager Camera2Source | tail -400 || true; kill "$pid" 2>/dev/null || true' EXIT
status=0
adb shell am instrument -w -r -e class com.boblost.studio.StudioLocalMp4Test "$app.test/androidx.test.runner.AndroidJUnitRunner" | tee "$RUNNER_TEMP/recording-test.log" || status=1
grep -q 'OK (1 test)' "$RUNNER_TEMP/recording-test.log" || status=1

# Additional isolated screen-capture test runs only for the composition candidate.
if [[ "${STUDIO_SCREEN_GEOMETRY_QA:-}" == 1 ]]; then
  adb shell appops set "$app" SYSTEM_ALERT_WINDOW allow
  adb shell am force-stop "$app"
  adb shell am instrument -w -r -e class com.boblost.studio.StudioScreenPlacementMp4Test "$app.test/androidx.test.runner.AndroidJUnitRunner" | tee "$RUNNER_TEMP/screen-placement-test.log" || status=1
  grep -q 'OK (1 test)' "$RUNNER_TEMP/screen-placement-test.log" || status=1
  cat "$RUNNER_TEMP/screen-placement-test.log" >> "$RUNNER_TEMP/recording-test.log"
fi

if [[ "${STUDIO_SOURCE_FILTER_QA:-}" == 1 ]]; then
  adb shell am force-stop "$app"
  adb shell am instrument -w -r -e sourceFilters 1 -e class com.boblost.studio.StudioLocalMp4Test "$app.test/androidx.test.runner.AndroidJUnitRunner" | tee "$RUNNER_TEMP/camera-source-filters-test.log" || status=1
  grep -q 'OK (1 test)' "$RUNNER_TEMP/camera-source-filters-test.log" || status=1
  cat "$RUNNER_TEMP/camera-source-filters-test.log" >> "$RUNNER_TEMP/recording-test.log"
  adb shell appops set "$app" SYSTEM_ALERT_WINDOW allow
  adb shell am force-stop "$app"
  adb shell am instrument -w -r -e sourceFilters 1 -e class com.boblost.studio.StudioScreenPlacementMp4Test "$app.test/androidx.test.runner.AndroidJUnitRunner" | tee "$RUNNER_TEMP/source-filters-test.log" || status=1
  grep -q 'OK (1 test)' "$RUNNER_TEMP/source-filters-test.log" || status=1
  cat "$RUNNER_TEMP/source-filters-test.log" >> "$RUNNER_TEMP/recording-test.log"
  adb shell am force-stop "$app"
  adb shell am instrument -w -r -e class com.boblost.studio.live.SourceFiltersGpuTest "$app.test/androidx.test.runner.AndroidJUnitRunner" | tee "$RUNNER_TEMP/source-filters-gpu.log" || status=1
  grep -q 'OK (1 test)' "$RUNNER_TEMP/source-filters-gpu.log" || status=1
  cat "$RUNNER_TEMP/source-filters-gpu.log" >> "$RUNNER_TEMP/recording-test.log"
fi

exit "$status"
