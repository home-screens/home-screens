#!/usr/bin/env bash
# End-to-end test for scripts/kiosk-update.sh against a local fixture server.
#
# The updater's whole value is that it fails safe: a hub that is down, a
# corrupt download, or a broken script must all leave the display running
# exactly what it was running before. Those are the cases worth testing, so
# most of what follows is failure paths.
set -euo pipefail

cd "$(dirname "$0")/.."   # scripts/
SCRIPTS_DIR="$(pwd)"
FIXTURES="${SCRIPTS_DIR}/__tests__/fixtures"

for tool in jq python3 sha256sum; do
  if ! command -v "${tool}" >/dev/null 2>&1; then
    echo "${tool} not installed: skipping kiosk-update test"
    exit 0
  fi
done

WORK="$(mktemp -d)"
SERVER_PID=""
cleanup() {
  [ -n "${SERVER_PID}" ] && kill "${SERVER_PID}" 2>/dev/null || true
  rm -rf "${WORK}"
}
trap cleanup EXIT

APP_DIR="${WORK}/app"
STATE="${WORK}/state"
STAGE="${WORK}/stage"
mkdir -p "${APP_DIR}/scripts" "${APP_DIR}/data" "${APP_DIR}/share" "${STATE}"

# Pick a free port so parallel CI jobs don't collide.
PORT="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')"

cat > "${APP_DIR}/data/kiosk.conf" <<EOF
DISPLAY_URL="http://127.0.0.1:${PORT}/display/testpi"
BACKEND_URL="http://127.0.0.1:${PORT}"
DISPLAY_ID="testpi"
EOF

install -m 0755 "${SCRIPTS_DIR}/kiosk-update.sh" "${APP_DIR}/scripts/kiosk-update.sh"
UPDATER="${APP_DIR}/scripts/kiosk-update.sh"

# Pre-existing files, so we can prove they survive a failed update and get
# moved aside (not deleted) on a successful one.
echo '#!/usr/bin/env bash' > "${APP_DIR}/scripts/kiosk-launcher.sh"
echo 'echo OLD-LAUNCHER' >> "${APP_DIR}/scripts/kiosk-launcher.sh"
chmod +x "${APP_DIR}/scripts/kiosk-launcher.sh"
echo '<html>OLD SPLASH</html>' > "${APP_DIR}/share/connecting.html"

# --- Fixture bundle helpers -------------------------------------------------

# build_bundle <version> [launcher-body]
# Writes state/bundle.tar.gz and state/manifest.json with a matching digest.
build_bundle() {
  local version="$1"
  local launcher_body="${2:-echo NEW-LAUNCHER}"

  rm -rf "${STAGE}"
  mkdir -p "${STAGE}/share" "${STAGE}/system"

  printf '#!/usr/bin/env bash\n%s\n' "${launcher_body}" > "${STAGE}/kiosk-launcher-display.sh"
  printf '#!/usr/bin/env bash\n# updater v%s\nexit 0\n' "${version}" > "${STAGE}/kiosk-update.sh"
  printf '#!/usr/bin/env bash\nexit 0\n' > "${STAGE}/kiosk-update-install.sh"
  printf '#!/usr/bin/env bash\n# power agent v%s\nexit 0\n' "${version}" > "${STAGE}/kiosk-power-agent.sh"
  printf '#!/usr/bin/env bash\n# screen settings v%s\nexit 0\n' "${version}" > "${STAGE}/kiosk-outputs.sh"
  printf '<html>NEW SPLASH %s</html>\n' "${version}" > "${STAGE}/share/connecting.html"
  printf '#!/usr/bin/env bash\nexit 0\n' > "${STAGE}/system/reporter.sh"

  ( cd "${STAGE}" && tar -czf "${STATE}/bundle.tar.gz" . )
  write_manifest "${version}" "$(sha256sum "${STATE}/bundle.tar.gz" | cut -d' ' -f1)" "false"
}

# The manifest lists the bundle's files like the real hub does; the updater
# checks them against the disk before trusting the version stamp.
write_manifest() {
  jq -n --arg v "$1" --arg s "$2" --argjson r "$3" \
    '{version: $v, sha256: $s, restartAdvised: $r, files: [
       {path: "kiosk-launcher-display.sh"}, {path: "kiosk-update.sh"},
       {path: "kiosk-update-install.sh"}, {path: "kiosk-power-agent.sh"},
       {path: "kiosk-outputs.sh"},
       {path: "share/connecting.html"}, {path: "system/reporter.sh"}
     ]}' > "${STATE}/manifest.json"
}

stamp() { cat "${APP_DIR}/data/kiosk-bundle.version" 2>/dev/null || echo ""; }

fail() { echo "FAIL: $*" >&2; exit 1; }

# --- Start the fixture hub --------------------------------------------------
build_bundle "2.0.0"
python3 "${FIXTURES}/kiosk-bundle-server.py" "${PORT}" "${STATE}" &
SERVER_PID=$!
for _ in $(seq 1 50); do
  curl -fsS --max-time 1 "http://127.0.0.1:${PORT}/api/display/kiosk-bundle?display=testpi&manifest=1" \
    >/dev/null 2>&1 && break
  sleep 0.1
done

echo "Test 1: applies an update and reports exit 10"
rc=0; "${UPDATER}" --timeout 5 || rc=$?
[ "${rc}" -eq 10 ] || fail "expected exit 10, got ${rc}"
[ "$(stamp)" = "2.0.0" ] || fail "stamp not written (got '$(stamp)')"
grep -q 'NEW-LAUNCHER' "${APP_DIR}/scripts/kiosk-launcher.sh" \
  || fail "launcher was not replaced"
grep -q 'NEW SPLASH' "${APP_DIR}/share/connecting.html" \
  || fail "splash was not replaced"
[ -x "${APP_DIR}/scripts/kiosk-launcher.sh" ] || fail "launcher lost its exec bit"
grep -q 'screen settings v2.0.0' "${APP_DIR}/scripts/kiosk-outputs.sh" \
  || fail "kiosk-outputs.sh was not installed"
[ -x "${APP_DIR}/scripts/kiosk-outputs.sh" ] || fail "kiosk-outputs.sh is not executable"

echo "Test 2: the bundle launcher lands at kiosk-launcher.sh, not its repo name"
# ~/.bash_profile execs scripts/kiosk-launcher.sh on every Pi in the field, so
# installing under the repo filename would leave the display booting the old one.
[ ! -f "${APP_DIR}/scripts/kiosk-launcher-display.sh" ] \
  || fail "installed under the repo filename instead of the boot filename"

echo "Test 3: the previous files are kept for manual rollback"
grep -q 'OLD-LAUNCHER' "${APP_DIR}/scripts/.prev/kiosk-launcher.sh" \
  || fail ".prev does not hold the previous launcher"

echo "Test 4: the updater replaced itself, and did so last"
grep -q 'updater v2.0.0' "${APP_DIR}/scripts/kiosk-update.sh" \
  || fail "updater did not replace itself"
grep -q 'kiosk-update' "${APP_DIR}/scripts/.prev/kiosk-update.sh" \
  || fail ".prev does not hold the previous updater"

# The self-replacement above swapped in the fixture's stub updater. Put the
# real one back, or every test below would silently exercise the stub and
# pass for the wrong reason.
install -m 0755 "${SCRIPTS_DIR}/kiosk-update.sh" "${UPDATER}"

echo "Test 5: a second run with the same version is a no-op"
rc=0; "${UPDATER}" --timeout 5 || rc=$?
[ "${rc}" -eq 0 ] || fail "expected exit 0 on an up-to-date spoke, got ${rc}"

echo "Test 5b: a current stamp does not excuse a file the manifest lists but the disk lacks"
# This is the shape of every Pi that was updated by an OLDER updater: that
# generation swapped in only the files it knew about, then stamped the new
# version. The new script (here: the power agent) must still arrive.
grep -q 'power agent v2.0.0' "${APP_DIR}/scripts/kiosk-power-agent.sh" \
  || fail "power agent was not installed by the first apply"
rm -f "${APP_DIR}/scripts/kiosk-power-agent.sh"
rc=0; "${UPDATER}" --timeout 5 || rc=$?
[ "${rc}" -eq 10 ] || fail "expected a reapply (exit 10) for an incomplete install, got ${rc}"
grep -q 'power agent v2.0.0' "${APP_DIR}/scripts/kiosk-power-agent.sh" \
  || fail "power agent was not restored by the reapply"
[ "$(stamp)" = "2.0.0" ] || fail "stamp changed on a reapply (got '$(stamp)')"
install -m 0755 "${SCRIPTS_DIR}/kiosk-update.sh" "${UPDATER}"
rc=0; "${UPDATER}" --timeout 5 || rc=$?
[ "${rc}" -eq 0 ] || fail "expected a no-op once the install is complete, got ${rc}"

echo "Test 6: a checksum mismatch changes nothing"
build_bundle "3.0.0"
write_manifest "3.0.0" "$(printf '0%.0s' $(seq 1 64))" "false"
rc=0; "${UPDATER}" --timeout 5 || rc=$?
[ "${rc}" -eq 0 ] || fail "expected a soft exit 0 on checksum mismatch, got ${rc}"
[ "$(stamp)" = "2.0.0" ] || fail "stamp advanced despite a bad checksum"
grep -q 'NEW SPLASH 2.0.0' "${APP_DIR}/share/connecting.html" \
  || fail "files were touched despite a bad checksum"

echo "Test 7: a syntax error in a bundled script changes nothing"
build_bundle "4.0.0" 'if [ broken'
rc=0; "${UPDATER}" --timeout 5 || rc=$?
[ "${rc}" -eq 0 ] || fail "expected a soft exit 0 on a syntax error, got ${rc}"
[ "$(stamp)" = "2.0.0" ] || fail "stamp advanced despite a syntax error"
grep -q 'NEW SPLASH 2.0.0' "${APP_DIR}/share/connecting.html" \
  || fail "files were touched despite a syntax error"

echo "Test 8: a concurrent run is skipped rather than racing the staging dir"
# The nightly timer and the launcher-run check can genuinely overlap. Both
# stage into one fixed directory, so a second runner must stand down instead
# of deleting files out from under the first one's privileged helper.
mkdir -p "${APP_DIR}/data/.kiosk-update.lock"
build_bundle "5.0.0"
rc=0; "${UPDATER}" --timeout 5 || rc=$?
[ "${rc}" -eq 0 ] || fail "expected exit 0 while another run holds the lock, got ${rc}"
[ "$(stamp)" = "2.0.0" ] || fail "a locked-out run still applied an update"
rmdir "${APP_DIR}/data/.kiosk-update.lock"

echo "Test 9: the lock is released after a normal run"
rc=0; "${UPDATER}" --timeout 5 || rc=$?
[ "${rc}" -eq 10 ] || fail "expected the update to apply once the lock cleared, got ${rc}"
[ ! -d "${APP_DIR}/data/.kiosk-update.lock" ] || fail "lock was left behind"
[ "$(stamp)" = "5.0.0" ] || fail "stamp did not advance (got '$(stamp)')"
install -m 0755 "${SCRIPTS_DIR}/kiosk-update.sh" "${UPDATER}"

echo "Test 10: a stale lock does not block updates forever"
mkdir -p "${APP_DIR}/data/.kiosk-update.lock"
# Backdate well past the 30-minute staleness threshold.
touch -t 200001010000 "${APP_DIR}/data/.kiosk-update.lock"
build_bundle "6.0.0"
rc=0; "${UPDATER}" --timeout 5 || rc=$?
[ "${rc}" -eq 10 ] || fail "a stale lock blocked the update (exit ${rc})"
[ "$(stamp)" = "6.0.0" ] || fail "stamp did not advance past a stale lock"
install -m 0755 "${SCRIPTS_DIR}/kiosk-update.sh" "${UPDATER}"

echo "Test 11: a partial apply does not stamp, so the next check retries"
# Point the updater at a privileged helper that exists but fails. The system
# half then can't be applied, and recording the new version anyway would
# strand the reporter and units until some later version bump.
FAKE_HELPER="${WORK}/fake-privileged.sh"
printf '#!/usr/bin/env bash\nexit 1\n' > "${FAKE_HELPER}"
chmod +x "${FAKE_HELPER}"
build_bundle "7.0.0"
sed "s#^PRIV_HELPER=.*#PRIV_HELPER=\"${FAKE_HELPER}\"#" "${SCRIPTS_DIR}/kiosk-update.sh" \
  > "${APP_DIR}/scripts/kiosk-update-partial.sh"
chmod +x "${APP_DIR}/scripts/kiosk-update-partial.sh"
# `sudo -n <helper>` is what actually fails here; on a host without passwordless
# sudo it fails for a different reason, which exercises the same branch.
rc=0; "${APP_DIR}/scripts/kiosk-update-partial.sh" --timeout 5 || rc=$?
[ "${rc}" -eq 10 ] || fail "expected exit 10 after a partial apply, got ${rc}"
[ "$(stamp)" = "6.0.0" ] || fail "stamp advanced despite the system half failing (got '$(stamp)')"
# The user-space half still landed: those files are the ones that matter most.
grep -q 'NEW SPLASH 7.0.0' "${APP_DIR}/share/connecting.html" \
  || fail "user-space files were not applied during a partial update"
install -m 0755 "${SCRIPTS_DIR}/kiosk-update.sh" "${UPDATER}"

echo "Test 11b: a restart the hub turns down is finished by a later tick"
# The timer runs hourly on the spoke's own clock (UTC) and the hub judges the
# quiet hours in the household's zone. A check that applies files while the
# display is in use must leave a restart pending, and a later check inside the
# hub's window must carry it out even though nothing new is downloaded.
STUBS="${WORK}/stubs"
mkdir -p "${STUBS}"
PKILL_LOG="${WORK}/pkill.log"
# Never the real pkill: on a developer machine it would kill their browser.
printf '#!/usr/bin/env bash\necho "$*" >> "%s"\n' "${PKILL_LOG}" > "${STUBS}/pkill"
chmod +x "${STUBS}/pkill"
PENDING="${APP_DIR}/data/kiosk-restart-pending"
pkills() { [ -f "${PKILL_LOG}" ] && wc -l < "${PKILL_LOG}" | tr -d ' ' || echo 0; }
timer_tick() { PATH="${STUBS}:${PATH}" "${UPDATER}" --timeout 5 --restart-if-advised; }
bundle_sha() { sha256sum "${STATE}/bundle.tar.gz" | cut -d' ' -f1; }

build_bundle "8.0.0"
rc=0; timer_tick || rc=$?
[ "${rc}" -eq 10 ] || fail "expected the update to apply on a timer tick, got ${rc}"
[ "$(pkills)" -eq 0 ] || fail "restarted a display the hub said was in use"
[ -f "${PENDING}" ] || fail "no restart was left pending after a turned-down restart"
install -m 0755 "${SCRIPTS_DIR}/kiosk-update.sh" "${UPDATER}"

rc=0; timer_tick || rc=$?
[ "${rc}" -eq 0 ] || fail "expected a no-op tick while still in use, got ${rc}"
[ "$(pkills)" -eq 0 ] || fail "restarted while the hub still said the display was in use"
[ -f "${PENDING}" ] || fail "the pending restart was dropped before it happened"

write_manifest "8.0.0" "$(bundle_sha)" "true"
rc=0; timer_tick || rc=$?
[ "${rc}" -eq 0 ] || fail "expected exit 0 from a restart-only tick, got ${rc}"
[ "$(pkills)" -eq 1 ] || fail "a pending restart was not carried out once the hub allowed it"
grep -q 'chromium' "${PKILL_LOG}" || fail "the restart did not target Chromium"
[ ! -f "${PENDING}" ] || fail "the pending restart was not cleared after restarting"

rc=0; timer_tick || rc=$?
[ "$(pkills)" -eq 1 ] || fail "restarted again with nothing pending"

echo "Test 11c: the launcher's own check clears a pending restart"
# The launcher runs the updater just before starting Chromium, which picks up
# everything on disk, so a later quiet-hours restart would be for nothing.
: > "${PENDING}"
rc=0; PATH="${STUBS}:${PATH}" "${UPDATER}" --timeout 5 || rc=$?
[ ! -f "${PENDING}" ] || fail "the launcher-run check left a restart pending"
[ "$(pkills)" -eq 1 ] || fail "the launcher-run check restarted Chromium itself"

echo "Test 11d: an update applied inside the hub's window restarts at once"
build_bundle "9.0.0"
write_manifest "9.0.0" "$(bundle_sha)" "true"
rc=0; timer_tick || rc=$?
[ "${rc}" -eq 10 ] || fail "expected the update to apply, got ${rc}"
[ "$(pkills)" -eq 2 ] || fail "an allowed restart did not happen right after applying"
[ ! -f "${PENDING}" ] || fail "a restart was left pending after restarting"
install -m 0755 "${SCRIPTS_DIR}/kiosk-update.sh" "${UPDATER}"

echo "Test 11e: inside the hub's window the helper may update the kiosk's programs, and a replaced one restarts the kiosk"
# The privileged helper brings Chromium and labwc up to date only while the
# window file the updater leaves for it is fresh, and leaves the changed file
# behind when it replaced one. A fake helper plays both halves.
WINDOW="${APP_DIR}/data/kiosk-upgrade-window"
CHANGED="${APP_DIR}/data/kiosk-session-packages-changed"
HELPER_LOG="${WORK}/helper.log"
PACKAGE_HELPER="${WORK}/package-helper.sh"
cat > "${PACKAGE_HELPER}" <<EOF
#!/usr/bin/env bash
if [ -e "${WINDOW}" ]; then echo "window open" >> "${HELPER_LOG}"; echo "chromium labwc" > "${CHANGED}"; else echo "window shut" >> "${HELPER_LOG}"; fi
exit 0
EOF
chmod +x "${PACKAGE_HELPER}"
sed -e "s#^PRIV_HELPER=.*#PRIV_HELPER=\"${PACKAGE_HELPER}\"#" -e "s#sudo -n \"\${PRIV_HELPER}\"#\"\${PRIV_HELPER}\"#" "${SCRIPTS_DIR}/kiosk-update.sh" \
  > "${APP_DIR}/scripts/kiosk-update-packages.sh"
chmod +x "${APP_DIR}/scripts/kiosk-update-packages.sh"
package_tick() { PATH="${STUBS}:${PATH}" "${APP_DIR}/scripts/kiosk-update-packages.sh" --timeout 5 --restart-if-advised; }
# Display in use: the window stays shut and nothing restarts.
write_manifest "9.0.0" "$(bundle_sha)" "false"
rm -f "${HELPER_LOG}"
rc=0; package_tick || rc=$?
[ "${rc}" -eq 0 ] || fail "expected a no-op tick, got ${rc}"
grep -qx 'window shut' "${HELPER_LOG}" || fail "the window was open while the display was in use"
[ "$(pkills)" -eq 2 ] || fail "restarted with nothing changed"
# Quiet hours: the window opens, the helper replaces a program, the kiosk restarts, the window closes again.
write_manifest "9.0.0" "$(bundle_sha)" "true"
rm -f "${HELPER_LOG}"
rc=0; package_tick || rc=$?
[ "${rc}" -eq 0 ] || fail "expected a no-op tick, got ${rc}"
grep -qx 'window open' "${HELPER_LOG}" || fail "the window did not open inside the hub's window"
[ "$(pkills)" -eq 3 ] || fail "a replaced program did not restart the kiosk"
[ ! -e "${CHANGED}" ] || fail "the changed file was not consumed"
[ ! -e "${WINDOW}" ] || fail "the window file was left open"

echo "Test 11f: Wi-Fi files an older helper passed over are fetched once more, without a restart"
# The helper that installs an update is the one from before it. It passes over
# the files it does not know and then replaces itself, so they need a second
# go with the new one, and only one: some Pis never take them.
FAKE_TIMER="${WORK}/wifi-watchdog.timer"
WIFI_HELPER="${WORK}/wifi-helper.sh"
wifi_helper() { printf '#!/usr/bin/env bash\necho ran >> "%s"\n%s\n' "${HELPER_LOG}" "$1" > "${WIFI_HELPER}"; chmod +x "${WIFI_HELPER}"; }
wifi_tick() {
  sed -e "s#^PRIV_HELPER=.*#PRIV_HELPER=\"${WIFI_HELPER}\"#" -e "s#sudo -n \"\${PRIV_HELPER}\"#\"\${PRIV_HELPER}\"#" \
    -e "s#^WIFI_TIMER=.*#WIFI_TIMER=\"${FAKE_TIMER}\"#" "${SCRIPTS_DIR}/kiosk-update.sh" > "${APP_DIR}/scripts/kiosk-update-wifi.sh"
  chmod +x "${APP_DIR}/scripts/kiosk-update-wifi.sh"
  PATH="${STUBS}:${PATH}" "${APP_DIR}/scripts/kiosk-update-wifi.sh" --timeout 5 --restart-if-advised
}
offer_wifi() {
  write_manifest "9.0.0" "$(bundle_sha)" "$1"
  jq '.files += [{path: "system/wifi-watchdog.timer"}]' "${STATE}/manifest.json" > "${STATE}/manifest.new"
  mv "${STATE}/manifest.new" "${STATE}/manifest.json"
}
wifi_helper "touch '${FAKE_TIMER}'"
# A hub from before these files does not offer them.
write_manifest "9.0.0" "$(bundle_sha)" "false"
rc=0; wifi_tick || rc=$?
[ "${rc}" -eq 0 ] || fail "reapplied for files the hub does not have (exit ${rc})"
rm -f "${FAKE_TIMER}"
# The display is in use: the files come, and no restart is asked for or left waiting.
offer_wifi false
rc=0; wifi_tick || rc=$?
[ "${rc}" -eq 10 ] || fail "expected the missing Wi-Fi files to be fetched, got ${rc}"
[ -e "${FAKE_TIMER}" ] || fail "the helper did not run with the files"
[ ! -f "${PENDING}" ] || fail "the Wi-Fi files left a restart waiting"
rc=0; wifi_tick || rc=$?
[ "${rc}" -eq 0 ] || fail "expected a no-op once they are there, got ${rc}"
# A helper that fails is asked again, one that leaves them out is not.
rm -f "${FAKE_TIMER}" "${APP_DIR}/data/kiosk-wifi-retried"
wifi_helper "exit 1"
rc=0; wifi_tick || rc=$?
rc=0; wifi_tick || rc=$?
[ "${rc}" -eq 10 ] || fail "a failed helper was not asked again, got ${rc}"
wifi_helper "exit 0"
rc=0; wifi_tick || rc=$?
[ "${rc}" -eq 10 ] || fail "expected one more go, got ${rc}"
rc=0; wifi_tick || rc=$?
[ "${rc}" -eq 0 ] || fail "asked every hour for files that never come, got ${rc}"
# In quiet hours the files alone still restart nothing, but one that waited is carried out.
rm -f "${APP_DIR}/data/kiosk-wifi-retried"
offer_wifi true
rc=0; wifi_tick || rc=$?
[ "$(pkills)" -eq 3 ] || fail "restarted for the Wi-Fi files alone"
rm -f "${APP_DIR}/data/kiosk-wifi-retried"
: > "${PENDING}"
rc=0; wifi_tick || rc=$?
[ "$(pkills)" -eq 4 ] || fail "a restart that was waiting got lost"
[ ! -f "${PENDING}" ] || fail "the restart is still waiting after it was done"

echo "Test 12: an unreachable hub changes nothing"
kill "${SERVER_PID}" 2>/dev/null || true
wait "${SERVER_PID}" 2>/dev/null || true
SERVER_PID=""
rc=0; "${UPDATER}" --timeout 2 || rc=$?
[ "${rc}" -eq 0 ] || fail "expected exit 0 when the hub is down, got ${rc}"
[ "$(stamp)" = "9.0.0" ] || fail "stamp changed while the hub was down"

echo "Test 13: a Pi with no hub in kiosk.conf is left alone"
# This is the guard that keeps the updater inert if it ever lands on a hub Pi,
# whose kiosk.conf carries no BACKEND_URL/DISPLAY_ID.
: > "${APP_DIR}/data/kiosk.conf"
rc=0; "${UPDATER}" --timeout 2 || rc=$?
[ "${rc}" -eq 0 ] || fail "expected exit 0 with no hub configured, got ${rc}"

echo "All kiosk-update tests passed."
