#!/usr/bin/env bash
# Behavioural test for scripts/kiosk-outputs.sh against stub wlr-randr,
# kanshi, pgrep, pkill, systemd-cat and logger.
#
# The script's whole job is that a rotated wall stays rotated, so beyond the
# kanshi config it writes, most of what follows checks the fallbacks: every
# path where kanshi cannot help still sets the screen once, as before.
set -euo pipefail

cd "$(dirname "$0")/.."   # scripts/
SCRIPTS_DIR="$(pwd)"

WORK="$(mktemp -d)"
KANSHI_PIDS="${WORK}/kanshi.pids"
# Stub kanshi processes stay up so that "is it still running" can be asked;
# they write their pid down so they can be stopped.
stop_stub_kanshi() {
  if [ -s "${KANSHI_PIDS}" ]; then
    xargs kill 2>/dev/null < "${KANSHI_PIDS}" || true
  fi
  : > "${KANSHI_PIDS}"
}
cleanup() {
  stop_stub_kanshi
  rm -rf "${WORK}"
}
trap cleanup EXIT

APP_DIR="${WORK}/app"
BIN="${WORK}/bin"
RUN_DIR="${WORK}/run"
HOME_DIR="${WORK}/home"
KANSHI_CONF="${HOME_DIR}/.config/kanshi/config"
mkdir -p "${APP_DIR}/scripts" "${APP_DIR}/data" "${BIN}" "${RUN_DIR}" "${HOME_DIR}"
install -m 0755 "${SCRIPTS_DIR}/kiosk-outputs.sh" "${APP_DIR}/scripts/kiosk-outputs.sh"
: > "${RUN_DIR}/wayland-0"

LISTING="${WORK}/listing"
WLR_LOG="${WORK}/wlr-randr.log"
KANSHI_LOG="${WORK}/kanshi.log"
PKILL_LOG="${WORK}/pkill.log"
LOGGER_LOG="${WORK}/logger.log"
PGREP_ANSWER="${WORK}/pgrep-answer"
REFUSE_MODES="${WORK}/refuse-modes"
KANSHI_DIES="${WORK}/kanshi-dies"

# Stub wlr-randr: with no arguments it prints the listing the test wants the
# compositor to report; otherwise it logs its arguments. --mode fails while
# the refuse-modes file exists, as for a mode the monitor does not list.
cat > "${BIN}/wlr-randr" <<EOF
#!/usr/bin/env bash
if [ \$# -eq 0 ]; then cat "${LISTING}"; exit 0; fi
echo "\$*" >> "${WLR_LOG}"
if [ -e "${REFUSE_MODES}" ] && [ "\${3:-}" = "--mode" ]; then exit 1; fi
exit 0
EOF

# Stub kanshi: logs how it was started, then stays up like the real daemon,
# or exits at once while the kanshi-dies file exists (a config it rejects).
cat > "${BIN}/kanshi" <<EOF
#!/usr/bin/env bash
echo "\$*" >> "${KANSHI_LOG}"
if [ -e "${KANSHI_DIES}" ]; then exit 1; fi
echo "\$\$" >> "${KANSHI_PIDS}"
exec sleep 30
EOF

# Stub pgrep: answers whatever pid the test wrote, or nothing.
cat > "${BIN}/pgrep" <<EOF
#!/usr/bin/env bash
if [ -s "${PGREP_ANSWER}" ]; then cat "${PGREP_ANSWER}"; exit 0; fi
exit 1
EOF

cat > "${BIN}/pkill" <<EOF
#!/usr/bin/env bash
echo "\$*" >> "${PKILL_LOG}"
exit 0
EOF

# Stub systemd-cat: drops its -t option and runs the command, as the real one
# execs it.
cat > "${BIN}/systemd-cat" <<EOF
#!/usr/bin/env bash
[ "\${1:-}" = "-t" ] && shift 2
exec "\$@"
EOF

cat > "${BIN}/logger" <<EOF
#!/usr/bin/env bash
echo "\$*" >> "${LOGGER_LOG}"
EOF
chmod +x "${BIN}"/*

# One output block as wlr-randr prints it: name, enabled, then its modes.
block() {
  local name="$1" enabled="$2"
  shift 2
  echo "${name} \"Some Vendor MODEL 1234 (${name})\""
  echo "  Make: Some Vendor"
  echo "  Enabled: ${enabled}"
  echo "  Modes:"
  local mode
  for mode in "$@"; do
    echo "    ${mode} px, 60.000000 Hz"
  done
  echo "  Position: 0,0"
  echo "  Transform: normal"
}

reset_state() {
  : > "${WLR_LOG}"
  : > "${KANSHI_LOG}"
  : > "${PKILL_LOG}"
  : > "${LOGGER_LOG}"
  : > "${PGREP_ANSWER}"
  rm -f "${REFUSE_MODES}" "${KANSHI_DIES}" "${RUN_DIR}/home-screens-panel" "${RUN_DIR}/home-screens-outputs-deferred"
  rm -rf "${HOME_DIR}/.config"
  stop_stub_kanshi
  block HDMI-A-1 yes 1920x1080 1280x720 > "${LISTING}"
  printf 'DISPLAY_MODE="1920x1080"\nDISPLAY_TRANSFORM="90"\nPI_VARIANT="lite"\n' > "${APP_DIR}/data/kiosk.conf"
}

# run <action> [PATH]: the script as a launcher or the app would run it, with
# the stubs first on PATH (or the PATH given).
run() {
  local path="${2:-${BIN}:/usr/bin:/bin}"
  env -i HOME="${HOME_DIR}" PATH="${path}" XDG_RUNTIME_DIR="${RUN_DIR}" \
    HS_OUTPUTS_START_WAIT=0.3 \
    bash "${APP_DIR}/scripts/kiosk-outputs.sh" "$1"
}

fail() {
  echo "FAIL: $1"
  for f in "${KANSHI_CONF}" "${WLR_LOG}" "${KANSHI_LOG}" "${PKILL_LOG}" "${LOGGER_LOG}"; do
    echo "--- ${f#"${WORK}"/}"
    cat "${f}" 2>/dev/null || echo "(absent)"
  done
  exit 1
}

expect_config_line() {
  grep -qxF -- "$1" "${KANSHI_CONF}" 2>/dev/null || fail "expected the kanshi config to hold: $1"
}

# A kanshi config with exactly these lines, the header comment aside.
expect_config() {
  local want got
  want="$(printf '%s\n' "$@")"
  got="$(grep -v '^#' "${KANSHI_CONF}" 2>/dev/null || true)"
  [ "${got}" = "${want}" ] || { echo "--- want"; echo "${want}"; fail "kanshi config did not match"; }
}

expect_no_config() {
  [ ! -e "${KANSHI_CONF}" ] || fail "expected no kanshi config to be written"
}

expect_wlr() {
  grep -qxF -- "$1" "${WLR_LOG}" || fail "expected wlr-randr $1"
}

expect_no_wlr() {
  [ ! -s "${WLR_LOG}" ] || fail "expected no wlr-randr changes"
}

expect_no_kanshi_start() {
  [ ! -s "${KANSHI_LOG}" ] || fail "expected kanshi not to be started"
}

# The script only waits HS_OUTPUTS_START_WAIT for the started kanshi to be
# alive; its stub writes its argument line a moment after that under load,
# so the line is waited for rather than asserted at once.
expect_kanshi_started() {
  local i
  for i in $(seq 1 30); do
    grep -qxF -- "-c ${KANSHI_CONF}" "${KANSHI_LOG}" 2>/dev/null && return 0
    sleep 0.1
  done
  fail "expected kanshi started with -c ${KANSHI_CONF}"
}

echo "Test 1: a launcher with no kanshi running writes the config and starts kanshi"
reset_state
run start
expect_config \
  'profile home-screens {' \
  '  output * transform 90 mode 1920x1080' \
  "  exec \"${APP_DIR}/scripts/kiosk-outputs.sh\" light" \
  '}' \
  'profile home-screens-two-screens {' \
  '  output HDMI-A-1 transform 90 mode 1920x1080' \
  '  output *' \
  "  exec \"${APP_DIR}/scripts/kiosk-outputs.sh\" light" \
  '}'
head -n 1 "${KANSHI_CONF}" | grep -q 'Written by Home Screens' || fail "expected the ownership marker on the first line"
expect_kanshi_started
expect_no_wlr
if ls "${KANSHI_CONF}".tmp.* > /dev/null 2>&1; then fail "left a temporary config behind"; fi

echo "Test 2: a launcher that finds kanshi running reloads it instead of starting another"
reset_state
echo 4242 > "${PGREP_ANSWER}"
run start
expect_config_line '  output * transform 90 mode 1920x1080'
grep -qxF -- "-HUP -u $(id -u) -x kanshi" "${PKILL_LOG}" || fail "expected kanshi reloaded with SIGHUP"
expect_no_kanshi_start
expect_no_wlr

echo "Test 3: a save with kanshi running rewrites the config and reloads it"
reset_state
echo 4242 > "${PGREP_ANSWER}"
run start
printf 'DISPLAY_MODE="1920x1080"\nDISPLAY_TRANSFORM="270"\n' > "${APP_DIR}/data/kiosk.conf"
: > "${PKILL_LOG}"
run apply
expect_config_line '  output * transform 270 mode 1920x1080'
expect_config_line '  output HDMI-A-1 transform 270 mode 1920x1080'
grep -qxF -- "-HUP -u $(id -u) -x kanshi" "${PKILL_LOG}" || fail "expected the save to reload kanshi"
expect_no_kanshi_start
expect_no_wlr

echo "Test 4: a save never starts kanshi, and sets the screen once when none is running"
reset_state
run apply
expect_config_line '  output * transform 90 mode 1920x1080'
expect_no_kanshi_start
[ ! -s "${PKILL_LOG}" ] || fail "nothing was running to reload"
expect_wlr '--output HDMI-A-1 --on --transform 90'
expect_wlr '--output HDMI-A-1 --mode 1920x1080'

echo "Test 5: no kanshi installed sets the screen once and writes no config"
reset_state
# A PATH holding every stub but kanshi.
NO_KANSHI_BIN="${WORK}/bin-no-kanshi"
rm -rf "${NO_KANSHI_BIN}"; mkdir -p "${NO_KANSHI_BIN}"
for stub in wlr-randr pgrep pkill systemd-cat logger; do cp "${BIN}/${stub}" "${NO_KANSHI_BIN}/"; done
run start "${NO_KANSHI_BIN}:/usr/bin:/bin"
expect_no_config
expect_wlr '--output HDMI-A-1 --on --transform 90'
expect_wlr '--output HDMI-A-1 --mode 1920x1080'
: > "${WLR_LOG}"
run apply "${NO_KANSHI_BIN}:/usr/bin:/bin"
expect_wlr '--output HDMI-A-1 --on --transform 90'

echo "Test 6: a resolution the monitor does not list is never sent to it"
reset_state
printf 'DISPLAY_MODE="1234x567"\nDISPLAY_TRANSFORM="90"\n' > "${APP_DIR}/data/kiosk.conf"
run start
expect_config_line '  output * transform 90'
expect_config_line '  output HDMI-A-1 transform 90'
if grep -v '^#' "${KANSHI_CONF}" | grep -q 'mode'; then fail "an unlisted mode reached the profile"; fi
expect_no_wlr
grep -q 'does not list 1234x567' "${LOGGER_LOG}" || fail "expected a note that the resolution was left alone"
# The same on every path that sets the screen once.
: > "${WLR_LOG}"
run start "${NO_KANSHI_BIN}:/usr/bin:/bin"
expect_wlr '--output HDMI-A-1 --on --transform 90'
if grep -q -- 'mode' "${WLR_LOG}"; then fail "an unlisted mode was sent to the screen"; fi

echo "Test 7: two screens, the first switched off: the lit one is named in the two-screen profile"
reset_state
{ block DP-1 no 1920x1080; block HDMI-A-2 yes 1920x1080; } > "${LISTING}"
run start
expect_config_line '  output * transform 90 mode 1920x1080'
expect_config_line '  output HDMI-A-2 transform 90 mode 1920x1080'
expect_no_wlr

echo "Test 8: three screens: no profile can match, so the screen is also set once"
reset_state
{ block HDMI-A-1 yes 1920x1080; block HDMI-A-2 yes 1920x1080; block DSI-1 yes 800x480; } > "${LISTING}"
echo 4242 > "${PGREP_ANSWER}"
run apply
expect_wlr '--output HDMI-A-1 --on --transform 90'
expect_wlr '--output HDMI-A-1 --mode 1920x1080'

echo "Test 9: a save leaves someone else's kanshi config alone and sets the screen once"
reset_state
mkdir -p "$(dirname "${KANSHI_CONF}")"
printf 'profile desk {\n  output HDMI-A-1 transform 180\n}\n' > "${KANSHI_CONF}"
echo 4242 > "${PGREP_ANSWER}"
run apply
grep -q 'profile desk' "${KANSHI_CONF}" || fail "a save replaced a config Home Screens did not write"
[ ! -s "${PKILL_LOG}" ] || fail "a save reloaded a kanshi reading someone else's config"
expect_wlr '--output HDMI-A-1 --on --transform 90'

echo "Test 10: a launcher moves someone else's config aside once, then owns the file"
reset_state
mkdir -p "$(dirname "${KANSHI_CONF}")"
printf 'profile desk {\n  output HDMI-A-1 transform 180\n}\n' > "${KANSHI_CONF}"
run start
grep -q 'profile desk' "${KANSHI_CONF}.before-home-screens" || fail "expected the old config kept beside ours"
expect_config_line '  output * transform 90 mode 1920x1080'
# Someone else writes the file again; the first backup must survive.
printf 'profile second {\n  output * transform 180\n}\n' > "${KANSHI_CONF}"
stop_stub_kanshi
run start
grep -q 'profile desk' "${KANSHI_CONF}.before-home-screens" || fail "the first backup was overwritten"
expect_config_line '  output * transform 90 mode 1920x1080'

echo "Test 11: no rotation in kiosk.conf, or a value that is not a rotation, writes normal"
reset_state
printf 'DISPLAY_MODE="1920x1080"\n' > "${APP_DIR}/data/kiosk.conf"
run start
expect_config_line '  output * transform normal mode 1920x1080'
reset_state
printf 'DISPLAY_TRANSFORM="45; rm -rf /"\n' > "${APP_DIR}/data/kiosk.conf"
run start
expect_config_line '  output * transform normal'
expect_config_line '  output HDMI-A-1 transform normal'

echo "Test 12: kanshi that stops right after starting falls back to setting the screen once"
reset_state
touch "${KANSHI_DIES}"
run start
[ -s "${KANSHI_LOG}" ] || fail "expected a start attempt"
expect_wlr '--output HDMI-A-1 --on --transform 90'
expect_wlr '--output HDMI-A-1 --mode 1920x1080'

echo "Test 13: no compositor (a laptop, a chroot) does nothing at all, and says so with exit 3"
reset_state
rm -f "${RUN_DIR}/wayland-0"
for action in start apply; do
  set +e
  run "${action}"
  RC=$?
  set -e
  [ "${RC}" -eq 3 ] || fail "expected exit 3 from ${action} with no compositor, got ${RC}"
done
expect_no_config
expect_no_wlr
expect_no_kanshi_start
: > "${RUN_DIR}/wayland-0"

echo "Test 14: no screen reported at boot still writes a profile kanshi applies later"
reset_state
: > "${LISTING}"
run start
expect_config_line '  output * transform 90'
expect_config_line '  output HDMI-A-1 transform 90'
grep -qxF -- "-c ${KANSHI_CONF}" "${KANSHI_LOG}" || fail "expected kanshi started for a screen that is not on yet"

echo "Test 15: a save or a start while the monitor is disconnected keeps the resolution it had"
reset_state
echo 4242 > "${PGREP_ANSWER}"
run start
expect_config_line '  output * transform 90 mode 1920x1080'
# The monitor drops off the HDMI line (standby); someone saves a new rotation.
: > "${LISTING}"
printf 'DISPLAY_MODE="1920x1080"\nDISPLAY_TRANSFORM="270"\n' > "${APP_DIR}/data/kiosk.conf"
run apply
expect_config_line '  output * transform 270 mode 1920x1080'
expect_config_line '  output HDMI-A-1 transform 270 mode 1920x1080'
# The Pi restarts with the screen still in standby.
run start
expect_config_line '  output * transform 270 mode 1920x1080'

echo "Test 16: a different resolution saved while the monitor is disconnected is not trusted"
reset_state
echo 4242 > "${PGREP_ANSWER}"
run start
: > "${LISTING}"
printf 'DISPLAY_MODE="1280x720"\nDISPLAY_TRANSFORM="90"\n' > "${APP_DIR}/data/kiosk.conf"
run apply
expect_config_line '  output * transform 90'
if grep -v '^#' "${KANSHI_CONF}" | grep -q 'mode'; then fail "a mode nobody checked reached the profile"; fi

echo "Test 17: a resolution the monitor stops listing leaves the profile once it is connected again"
reset_state
echo 4242 > "${PGREP_ANSWER}"
run start
expect_config_line '  output * transform 90 mode 1920x1080'
block HDMI-A-1 yes 1280x720 > "${LISTING}"
run apply
expect_config_line '  output * transform 90'
if grep -v '^#' "${KANSHI_CONF}" | grep -q 'mode'; then fail "a mode the monitor no longer lists stayed in the profile"; fi

echo "Test 18: anything but a known action is refused"
reset_state
set +e
env -i HOME="${HOME_DIR}" PATH="${BIN}:/usr/bin:/bin" XDG_RUNTIME_DIR="${RUN_DIR}" \
  bash "${APP_DIR}/scripts/kiosk-outputs.sh" > /dev/null 2>&1
RC=$?
set -e
[ "${RC}" -eq 2 ] || fail "expected exit 2 with no action, got ${RC}"
expect_no_config

# With autoEnableOutputs off in rc.xml, nothing lights a screen at a kiosk
# start but this script, and labwc 0.20 does not act on kanshi's own
# configuration for a reconnected screen.
echo "Test 19: a start that finds the screen off switches it on, rotated, and still starts kanshi"
reset_state
block HDMI-A-1 no 1920x1080 1280x720 > "${LISTING}"
run start
expect_kanshi_started
expect_wlr '--output HDMI-A-1 --on --transform 90'
expect_wlr '--output HDMI-A-1 --mode 1920x1080'
grep -q 'switching it on before kanshi' "${LOGGER_LOG}" || fail "expected a note that the screen was switched on"

echo "Test 20: light switches on every screen that is off, the chosen one with its settings"
reset_state
{ block HDMI-A-1 no 1920x1080; block HDMI-A-2 no 1280x720; } > "${LISTING}"
run light
expect_wlr '--output HDMI-A-1 --on --transform 90'
expect_wlr '--output HDMI-A-1 --mode 1920x1080'
expect_wlr '--output HDMI-A-2 --on'
[ "$(wc -l < "${WLR_LOG}")" -eq 3 ] || fail "expected exactly three wlr-randr changes"
expect_no_config
expect_no_kanshi_start
# Screens already on are left alone.
: > "${WLR_LOG}"
block HDMI-A-1 yes 1920x1080 > "${LISTING}"
run light
expect_no_wlr
# Nothing while the power agent holds the screen off.
block HDMI-A-1 no 1920x1080 > "${LISTING}"
echo off > "${RUN_DIR}/home-screens-panel"
run light
expect_no_wlr

echo "Test 21: a save while the power agent holds the screen off only writes the config"
reset_state
echo off > "${RUN_DIR}/home-screens-panel"
printf 'DISPLAY_MODE="1920x1080"\nDISPLAY_TRANSFORM="270"\n' > "${APP_DIR}/data/kiosk.conf"
run apply
expect_config_line '  output * transform 270 mode 1920x1080'
expect_no_kanshi_start
expect_no_wlr
grep -q 'switched off' "${LOGGER_LOG}" || fail "expected a note that the settings wait for the wake"
[ -e "${RUN_DIR}/home-screens-outputs-deferred" ] || fail "expected the deferred marker for the wake to replay"
# The same save with the screen on sets it once, as before, and clears the marker.
echo on > "${RUN_DIR}/home-screens-panel"
run apply
expect_wlr '--output HDMI-A-1 --on --transform 270'
[ ! -e "${RUN_DIR}/home-screens-outputs-deferred" ] || fail "expected the deferred marker cleared once the settings reached the screen"

echo "Test 22: with no kanshi installed, a save while the screen is off touches nothing, and a start at wake sets it"
reset_state
echo off > "${RUN_DIR}/home-screens-panel"
run apply "${NO_KANSHI_BIN}:/usr/bin:/bin"
expect_no_config
expect_no_wlr
[ -e "${RUN_DIR}/home-screens-outputs-deferred" ] || fail "expected the deferred marker"
echo on > "${RUN_DIR}/home-screens-panel"
run start "${NO_KANSHI_BIN}:/usr/bin:/bin"
expect_wlr '--output HDMI-A-1 --on --transform 90'
[ ! -e "${RUN_DIR}/home-screens-outputs-deferred" ] || fail "expected the deferred marker cleared by the start"

# A panel that is tall by nature, as wlr-randr lists one: its own size marked
# preferred, and a size forced on it earlier listed without the comma.
tall_panel() {
  echo 'DSI-2 "(null) (null) (DSI-2)"'
  echo "  Enabled: yes"
  echo "  Modes:"
  echo "    1200x1920 px, 60.018002 Hz (preferred)"
  echo "    1200x1980 px, 59.987999 Hz"
  echo "    1920x1200 px (current)"
  echo "  Position: 0,0"
  echo "  Transform: normal"
}
PANEL_SHAPE_FILE="${HOME_DIR}/.config/home-screens/panel-shape"

# tall_case <orientation> <saved rotation> <rotation on the screen>
tall_case() {
  reset_state
  tall_panel > "${LISTING}"
  {
    echo 'DISPLAY_MODE="1920x1200"'
    [ "$2" = "normal" ] || echo "DISPLAY_TRANSFORM=\"$2\""
    [ -z "$1" ] || echo "DISPLAY_ORIENTATION=\"$1\""
  } > "${APP_DIR}/data/kiosk.conf"
  run start
  expect_config_line "  output * transform $3 mode 1200x1920"
  expect_config_line "  output DSI-2 transform $3 mode 1200x1920"
  [ "$(run transform)" = "$3" ] || fail "expected transform to print $3 for $1 saved as $2"
}

echo "Test 23: a screen that is tall by nature gets its own resolution and the rotation its wall needs"
# What the editor saves: Portrait is 90 or 270, Landscape is none or 180.
tall_case portrait 90 normal
tall_case portrait 270 180
tall_case landscape normal 270
tall_case landscape 180 90
# A rotation that already gives the wanted shape is left as it is.
tall_case portrait normal normal
tall_case portrait 180 180
tall_case landscape 90 90
tall_case landscape 270 270
# No orientation in kiosk.conf: the saved rotation, as before.
tall_case "" 90 90
tall_case "" normal normal
expect_no_wlr
[ "$(cat "${PANEL_SHAPE_FILE}")" = "portrait" ] || fail "expected the screen's shape to be remembered"

echo "Test 24: a wide monitor takes the saved rotation whatever the orientation says"
reset_state
printf 'DISPLAY_MODE="1920x1080"\nDISPLAY_ORIENTATION="portrait"\n' > "${APP_DIR}/data/kiosk.conf"
run start
expect_config_line '  output * transform normal mode 1920x1080'
[ "$(run transform)" = "normal" ] || fail "expected a wide monitor to keep its saved rotation"
[ "$(cat "${PANEL_SHAPE_FILE}")" = "landscape" ] || fail "expected the screen's shape to be remembered"

echo "Test 25: with the tall screen disconnected, or no kiosk session, the remembered shape decides"
reset_state
tall_panel > "${LISTING}"
printf 'DISPLAY_MODE="1920x1200"\nDISPLAY_TRANSFORM="90"\nDISPLAY_ORIENTATION="portrait"\n' > "${APP_DIR}/data/kiosk.conf"
echo 4242 > "${PGREP_ANSWER}"
run start
: > "${LISTING}"
printf 'DISPLAY_MODE="1920x1200"\nDISPLAY_ORIENTATION="landscape"\n' > "${APP_DIR}/data/kiosk.conf"
run apply
expect_config_line '  output * transform 270 mode 1200x1920'
rm -f "${RUN_DIR}/wayland-0"
[ "$(run transform)" = "270" ] || fail "expected transform to answer from the remembered shape with no session"
: > "${RUN_DIR}/wayland-0"

echo "Test 26: learning the screen's shape lets touch catch up, once"
reset_state
tall_panel > "${LISTING}"
printf '#!/usr/bin/env bash\necho ran >> "%s"\n' "${WORK}/labwc-rc.log" > "${APP_DIR}/scripts/labwc-rc.sh"
chmod +x "${APP_DIR}/scripts/labwc-rc.sh"
: > "${WORK}/labwc-rc.log"
run start
run apply
run light
rm -f "${APP_DIR}/scripts/labwc-rc.sh"
[ "$(wc -l < "${WORK}/labwc-rc.log")" -eq 1 ] || fail "expected labwc-rc.sh run once, when the shape was news"

echo "All kiosk-outputs tests passed."
