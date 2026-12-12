#!/usr/bin/env bash
# Turn the startup picture (the Plymouth boot splash) the way the screen is
# turned.
#
#   bash scripts/splash-orientation.sh            # rotation from data/kiosk.conf
#   bash scripts/splash-orientation.sh 90         # 90, 180, 270, or normal
#
# The splash is drawn before labwc starts, so the rotation labwc applies never
# reaches it and a portrait screen showed it sideways. The kernel can be told
# how the panel is mounted, on its command line:
#
#   video=HDMI-A-1:panel_orientation=left_side_up
#
# Plymouth reads that and turns the whole splash itself; labwc ignores it, so
# the kiosk is still turned once, by kanshi or wlr-randr as before. This
# script keeps that one word in /boot/firmware/cmdline.txt in step with
# DISPLAY_TRANSFORM. It takes effect on the next restart.
#
# Which word goes with which rotation was read off a Pi 4's HDMI output with
# both pictures captured: under `wlr-randr --transform 90` the top of the
# page is at the panel's own left edge, which the kernel calls left_side_up.
#
# It is called by setup-system on every install and update, by the
# display-only installer, by rotate-display.sh, and by the app when a
# rotation is saved in the editor. Changing the file needs root. Where there
# is no way to get it without asking (the app's own account on a Pi set up
# without passwordless sudo), nothing is changed and the next update puts it
# right. A mirrored rotation has no word and counts as not turned.
#
# This must never fail its caller: every path ends in exit 0. It prints
# "changed" when it rewrote the file.
#
# The three functions are pure and tested in
# scripts/__tests__/splash-orientation.test.ts, which sources this file.
set -u

# hs_panel_orientation_for_transform <transform>: the kernel's word, or
# nothing for no rotation, a mirrored one, or anything unknown.
hs_panel_orientation_for_transform() {
  case "${1:-}" in
    90)  echo "left_side_up" ;;
    180) echo "upside_down" ;;
    270) echo "right_side_up" ;;
  esac
}

# hs_detect_drm_connector [sysfs drm dir]: the first connected output's name
# as the kernel command line wants it (HDMI-A-1), or nothing.
hs_detect_drm_connector() {
  local root="${1:-/sys/class/drm}" status name
  for status in "${root}"/card*-*/status; do
    [ -f "${status}" ] || continue
    [ "$(cat "${status}" 2>/dev/null)" = "connected" ] || continue
    name="$(basename "$(dirname "${status}")")"
    echo "${name#card*-}"
    return 0
  done
  return 0
}

# hs_apply_splash_orientation <cmdline text> <connector> <orientation>: the
# command line with our word taken out and, when both are given, the new one
# added at the end. Only a word that is exactly
# video=<output>:panel_orientation=<value> is ours; someone's own
# video=HDMI-A-1:1920x1080@60 stays. Always one line.
hs_apply_splash_orientation() {
  local connector="${2:-}" orientation="${3:-}" out="" token
  local -a tokens=()
  read -r -a tokens <<< "${1:-}"
  for token in ${tokens[@]+"${tokens[@]}"}; do
    if [[ "${token}" =~ ^video=[A-Za-z0-9-]+:panel_orientation=[a-z_]+$ ]]; then
      continue
    fi
    out="${out:+${out} }${token}"
  done
  if [ -n "${connector}" ] && [ -n "${orientation}" ]; then
    out="${out:+${out} }video=${connector}:panel_orientation=${orientation}"
  fi
  echo "${out}"
}

# The word of ours that is in the text now, or nothing.
hs_current_splash_orientation() {
  local token found=""
  local -a tokens=()
  read -r -a tokens <<< "${1:-}"
  for token in ${tokens[@]+"${tokens[@]}"}; do
    if [[ "${token}" =~ ^video=[A-Za-z0-9-]+:panel_orientation=[a-z_]+$ ]]; then
      found="${token}"
    fi
  done
  echo "${found}"
}

hs_splash_orientation_main() {
  local cmdline="${HS_CMDLINE_FILE:-/boot/firmware/cmdline.txt}"
  local app_dir transform="" current desired="" orientation connector next

  # An image build has no real screen attached, and no command line of its own.
  [ -n "${HS_CHROOT:-}" ] && return 0
  [ -f "${cmdline}" ] || return 0

  if [ "$#" -ge 1 ]; then
    transform="$1"
  else
    app_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
    # Read, not sourced: this may run as root and the file is the kiosk user's.
    transform="$(sed -n 's/^DISPLAY_TRANSFORM="\([a-z0-9-]*\)"$/\1/p' "${app_dir}/data/kiosk.conf" 2>/dev/null | tail -n 1)"
  fi

  current="$(head -n 1 "${cmdline}" 2>/dev/null)" || return 0
  [ -n "${current}" ] || return 0

  orientation="$(hs_panel_orientation_for_transform "${transform}")"
  if [ -n "${orientation}" ]; then
    connector="$(hs_detect_drm_connector "${HS_DRM_ROOT:-/sys/class/drm}")"
    # No screen found to name: leave whatever is there.
    [ -n "${connector}" ] || return 0
    desired="video=${connector}:panel_orientation=${orientation}"
  fi

  [ "$(hs_current_splash_orientation "${current}")" = "${desired}" ] && return 0

  next="$(hs_apply_splash_orientation "${current}" "${connector:-}" "${orientation}")"
  # A Pi with an empty command line does not start. Never write one.
  [ -n "${next}" ] || return 0

  if [ -w "${cmdline}" ]; then
    echo "${next}" > "${cmdline}" || return 0
  elif sudo -n true 2>/dev/null; then
    echo "${next}" | sudo -n tee "${cmdline}" > /dev/null || return 0
  elif [ -t 0 ]; then
    echo "${next}" | sudo tee "${cmdline}" > /dev/null || return 0
  else
    return 0
  fi
  echo "changed"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  hs_splash_orientation_main "$@" || true
  exit 0
fi
