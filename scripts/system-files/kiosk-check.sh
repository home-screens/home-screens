#!/usr/bin/env bash
# Says, in plain words, whether this computer's own screen is showing Home
# Screens, and if not, which link in the chain is missing.
#
# The screen's picture comes from a chain no systemd unit covers: the sign-in
# on tty1 signs the kiosk user in by itself, its login script starts labwc,
# and labwc's launcher starts Chromium. When any of those is missing the wall
# is black while the Home Screens service is healthy, so every other check
# reads fine. This runs 90 seconds after start and every five minutes
# (home-screens-kiosk-check.timer), writes what it found to
# /run/home-screens-kiosk-check.txt for the diagnostics download and the
# editor's Status page (which reads the "code:" line and says it in the
# family's language; src/lib/own-screen-check.ts lists the codes), and says so
# in the journal (tag home-screens-kiosk-check) whenever the answer changes.
#
# The file is under /run, so it never outlives a restart: an answer there is
# from this boot.
#
# It only looks. It never restarts or repairs anything.
set -u

OUT="${HS_KIOSK_CHECK_FILE:-/run/home-screens-kiosk-check.txt}"
AUTOLOGIN_CONF="${HS_AUTOLOGIN_CONF:-/etc/systemd/system/getty@tty1.service.d/autologin.conf}"
DRM_ROOT="${HS_DRM_ROOT:-/sys/class/drm}"

KIOSK_USER=""
if [ -r "${AUTOLOGIN_CONF}" ]; then
  KIOSK_USER="$(sed -n 's/^ExecStart=.*--autologin \([A-Za-z0-9._-]*\).*/\1/p' "${AUTOLOGIN_CONF}" | tail -n 1)"
fi

# Screens the kernel sees plugged in, by name. "unknown" when it lists no
# outputs at all (a computer with no display hardware it can ask).
SCREENS=""
SCREEN_STATE="unknown"
for status in "${DRM_ROOT}"/card*-*/status; do
  [ -f "${status}" ] || continue
  name="$(basename "$(dirname "${status}")")"
  case "${name}" in *Writeback*) continue ;; esac
  [ "${SCREEN_STATE}" = "unknown" ] && SCREEN_STATE="none"
  if [ "$(cat "${status}" 2>/dev/null)" = "connected" ]; then
    SCREEN_STATE="yes"
    SCREENS="${SCREENS:+${SCREENS}, }${name#card*-}"
  fi
done

running() { [ "$1" = "yes" ] && echo "running" || echo "not running"; }
unit_active() { systemctl is-active --quiet "$1" 2>/dev/null && echo yes || echo no; }

GETTY="$(unit_active getty@tty1.service)"
SERVICE="$(unit_active home-screens.service)"
SIGNED_IN="no"; LABWC="no"; BROWSER="no"
if [ -n "${KIOSK_USER}" ]; then
  pgrep -u "${KIOSK_USER}" -t tty1 >/dev/null 2>&1 && SIGNED_IN="yes"
  pgrep -u "${KIOSK_USER}" -x labwc >/dev/null 2>&1 && LABWC="yes"
  pgrep -u "${KIOSK_USER}" -f 'chrom(e|ium)' >/dev/null 2>&1 && BROWSER="yes"
fi

# The first missing link is the reason; the ones after it are missing because
# of it.
RESULT="problem"
if [ -z "${KIOSK_USER}" ]; then
  RESULT="not-set-up"
  CODE="not-set-up"
  REASON="This computer is not set up to sign in to its own screen by itself, so it shows nothing there. (No automatic sign-in on tty1 was found.)"
elif [ "${LABWC}" = "no" ] && [ "${GETTY}" = "no" ]; then
  CODE="no-sign-in"
  REASON="The sign-in on the screen is not running (getty@tty1), so nothing after it started."
elif [ "${LABWC}" = "no" ] && [ "${SIGNED_IN}" = "no" ]; then
  CODE="not-signed-in"
  REASON="Nobody is signed in on the screen. The automatic sign-in as ${KIOSK_USER} did not happen."
elif [ "${LABWC}" = "no" ]; then
  CODE="no-desktop"
  REASON="${KIOSK_USER} is signed in on the screen, but the window system (labwc) is not running. It may be stopping as soon as it starts."
elif [ "${BROWSER}" = "no" ]; then
  CODE="no-browser"
  REASON="The window system is running but the browser (Chromium) is not. It may be stopping as soon as it starts."
elif [ "${SERVICE}" = "no" ]; then
  CODE="no-service"
  REASON="The browser is running, but the Home Screens service is not, so it has nothing to show."
elif [ "${SCREEN_STATE}" = "none" ]; then
  CODE="no-screen"
  REASON="Everything is running, but no screen is plugged in: the HDMI ports see nothing connected."
else
  RESULT="ok"
  CODE="ok"
  REASON="The screen's browser is running."
fi

UPTIME_S="$(cut -d. -f1 /proc/uptime 2>/dev/null || echo "?")"
REPORT="result: ${RESULT}
${REASON}

code: ${CODE}
checked: $(date -u +%Y-%m-%dT%H:%M:%SZ), ${UPTIME_S} seconds after this computer started
screen plugged in: ${SCREEN_STATE}${SCREENS:+ (${SCREENS})}
sign-in on the screen (getty@tty1): $(running "${GETTY}")
signs in by itself as: ${KIOSK_USER:-nobody}
signed in on the screen: ${SIGNED_IN}
window system (labwc): $(running "${LABWC}")
browser (Chromium): $(running "${BROWSER}")
Home Screens service: $(running "${SERVICE}")"

# One journal line when the answer changes, not one every five minutes.
BEFORE="$(sed -n '2p' "${OUT}" 2>/dev/null || true)"
if [ "${BEFORE}" != "${REASON}" ]; then
  logger -t home-screens-kiosk-check "${RESULT}: ${REASON}" 2>/dev/null || true
fi

TMP="${OUT}.tmp.$$"
if printf '%s\n' "${REPORT}" > "${TMP}" 2>/dev/null; then
  chmod 0644 "${TMP}" 2>/dev/null || true
  mv -f "${TMP}" "${OUT}" 2>/dev/null || rm -f "${TMP}"
fi
exit 0
