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
adb start-server
df -h / | tail -1
emulator -avd studio33 -port 5554 -no-window -no-boot-anim -no-snapshot -gpu swiftshader_indirect -memory 2048 -cores 2 -partition-size 2048 -camera-back emulated -camera-front emulated -noaudio > "$RUNNER_TEMP/avd.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
kill -0 "$pid" || { tail -25 "$RUNNER_TEMP/avd.log"; exit 1; }
for i in {1..120}; do
 if ! kill -0 "$pid" 2>/dev/null; then tail -45 "$RUNNER_TEMP/avd.log"; exit 1; fi
 if [[ "$(adb get-state 2>/dev/null || true)" == device ]]; then break; fi
 sleep 2
done
adb devices
if [[ "$(adb get-state 2>/dev/null || true)" != device ]]; then tail -45 "$RUNNER_TEMP/avd.log"; exit 1; fi
timeout 180 bash -c 'until [[ $(adb shell getprop sys.boot_completed | tr -d "\r") == 1 ]]; do sleep 2; done'
adb shell input keyevent 82
adb shell getprop ro.build.version.sdk | grep -w 33
app=com.boblost.studio.qa
adb install Bob-Lost-Studio-QA.apk
adb shell am start -W -n "$app/com.boblost.studio.MainActivity" |grep 'Status: ok'
adb shell cmd package resolve-activity --brief -a android.intent.action.VIEW -d 'com.boblost.studio.qa://oauth/callback' |grep -F "$app/"
if adb shell cmd package resolve-activity --brief -a android.intent.action.VIEW -d 'com.boblost.studio://oauth/callback' |grep -F "$app/"; then exit 1; fi
for n in {1..20}; do
 sleep 2
 adb shell uiautomator dump /sdcard/qa.xml >/dev/null || continue
 if adb exec-out cat /sdcard/qa.xml | grep -F 'Verificar novamente' >/dev/null; then
   echo 'QA launcher loaded on Android 13'
   exit 0
 fi
done
exit 1

