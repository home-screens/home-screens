#!/usr/bin/env bash
# Brings the Raspberry Pi's own software up to date, when a person asks for it
# in Settings > System & updates.
#
# Usage: system-update.sh <action>
#   check    Look for updates. Changes nothing but apt's lists. One JSON line.
#   start    Run the update as a systemd unit of its own. One JSON line.
#   run      The update itself. Only that unit calls it.
#   stop     Ask a running update to stop. Works until installing begins.
#   settle   After the restart: keep the new kernel or go back to the old one.
#
# Rules this file keeps:
#   - It never removes a package and never moves to another Debian version:
#     `apt-get upgrade --with-new-pkgs`, never full-upgrade or autoremove.
#   - Checking and downloading have time limits. Installing has none and cannot
#     be stopped: a kernel cut off halfway is how a Pi stops booting.
#   - From before the install until the new kernel has proved itself, a plain
#     start of the Pi uses a copy of the boot files that were working. The new
#     ones are started once with the firmware's "tryboot", which any crash,
#     freeze or power cut ends.
#
# There is no `set -e`: a failed write of a progress file must never end an
# install. Every step that matters is checked where it is made.
set -uo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
source "${APP_DIR}/scripts/lib/common.sh"

DATA_DIR="${APP_DIR}/data"
STATE_FILE="${DATA_DIR}/system-update.json"
LOG_FILE="${DATA_DIR}/system-update.log"
STOP_FILE="${DATA_DIR}/system-update.stop"
# The kernel this Pi did not come up with, and how many times.
FAILED_KERNEL_FILE="${DATA_DIR}/system-update-failed-kernel"
# The hub makes this file each time the screen plugged into it checks in, while
# an update is running. See noteOwnScreen in system-update-state.ts.
BEAT_FILE="${DATA_DIR}/system-update-wall"

UNIT="home-screens-system-update"
SETTLE_UNIT="home-screens-system-update-settle"

# Test seams, never set on a device.
BOOT_DIR="${HS_BOOT_DIR:-/boot/firmware}"
KERNEL_DIR="${HS_KERNEL_DIR:-/boot}"
UNIT_DIR="${HS_UNIT_DIR:-/etc/systemd/system}"
BOOT_ID_PATH="${HS_BOOT_ID_PATH:-/proc/sys/kernel/random/boot_id}"
CMDLINE_PATH="${HS_CMDLINE_PATH:-/proc/cmdline}"
NET_DIR="${HS_NET_DIR:-/sys/class/net}"
ARCHIVES_DIR="${HS_ARCHIVES_DIR:-/var/cache/apt/archives}"
DPKG_LOCK="${HS_DPKG_LOCK:-/var/lib/dpkg/lock-frontend}"
LOCKS_PATH="${HS_LOCKS_PATH:-/proc/locks}"

# A word on the command line of a trial start. The firmware ignores a folder it
# finds incomplete and says nothing, so this is what proves ours was used.
TRY_WORD="hs_update_try=1"
OLD_DIR="hs-old"
TRY_DIR="hs-try"
# What the copy in hs-old is of, kept inside it. Not compared with /boot: a
# kernel can be put out again under the same version, over the same file.
OLD_NOTE="hs-copy"
BLOCK_START="# >>> home-screens-update"
BLOCK_END="# <<< home-screens-update"

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
boot_id() { tr -d '[:space:]' < "${BOOT_ID_PATH}" 2>/dev/null; }
fail_json() { printf '{"ok":false,"reason":"%s"}\n' "$1"; }

# ─── Progress ───
#
# One line of JSON, replaced whole. Every value is a number, a word from this
# file or a date, so nothing needs escaping.

S_STAGE="" S_STARTED="" S_STAGE_AT="" S_FINISHED="" S_BOOT="" S_RESULT="" S_REASON=""
S_COUNT=0 S_TOTAL=0 S_DONE=0 S_PCT=0 S_BYTES=0 S_NEED_KB=0 S_FREE_KB=0
S_TRIAL=false S_WALL=false S_BEAT=false S_TOUCHED=false S_AGAIN=false S_NETS=""

write_state() {
  printf '{"stage":"%s","startedAt":"%s","stageAt":"%s","updatedAt":"%s","finishedAt":"%s","bootId":"%s","result":"%s","reason":"%s","count":%s,"total":%s,"done":%s,"percent":%s,"bytes":%s,"needKb":%s,"freeKb":%s,"nets":"%s","trial":%s,"wall":%s,"beat":%s,"touched":%s,"again":%s}\n' \
    "${S_STAGE}" "${S_STARTED}" "${S_STAGE_AT}" "$(now)" "${S_FINISHED}" "${S_BOOT}" "${S_RESULT}" "${S_REASON}" \
    "${S_COUNT}" "${S_TOTAL}" "${S_DONE}" "${S_PCT}" "${S_BYTES}" "${S_NEED_KB}" "${S_FREE_KB}" \
    "${S_NETS}" "${S_TRIAL}" "${S_WALL}" "${S_BEAT}" "${S_TOUCHED}" "${S_AGAIN}" > "${STATE_FILE}.tmp" 2>/dev/null \
    && mv -f "${STATE_FILE}.tmp" "${STATE_FILE}" 2>/dev/null
}

state_text() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" "${STATE_FILE}" 2>/dev/null | head -n 1; }
state_word() { sed -n "s/.*\"$1\":\([a-z0-9]*\)[,}].*/\1/p" "${STATE_FILE}" 2>/dev/null | head -n 1; }

load_state() {
  [ -f "${STATE_FILE}" ] || return 1
  S_STAGE="$(state_text stage)" S_STARTED="$(state_text startedAt)" S_STAGE_AT="$(state_text stageAt)"
  S_FINISHED="$(state_text finishedAt)" S_BOOT="$(state_text bootId)"
  S_RESULT="$(state_text result)" S_REASON="$(state_text reason)"
  S_COUNT="$(state_word count)" S_TOTAL="$(state_word total)" S_DONE="$(state_word "done")"
  S_PCT="$(state_word percent)" S_BYTES="$(state_word bytes)"
  S_NEED_KB="$(state_word needKb)" S_FREE_KB="$(state_word freeKb)"
  S_TRIAL="$(state_word trial)" S_WALL="$(state_word wall)" S_TOUCHED="$(state_word touched)"
  S_BEAT="$(state_word beat)" S_AGAIN="$(state_word again)" S_NETS="$(state_text nets)"
  [ -n "${S_STAGE}" ]
}

# Fails when the record did not reach the card.
set_stage() {
  S_STAGE="$1" S_STAGE_AT="$(now)" S_DONE=0 S_PCT=0
  log "== $1"
  write_state
}

log() { printf '%s\n' "$*" >> "${LOG_FILE}" 2>/dev/null; }

finish() {
  S_STAGE="finished" S_RESULT="$1" S_REASON="${2:-}" S_FINISHED="$(now)"
  write_state
  log "== finished: $1 ${2:-}"
  sync
}

give_up() {
  finish failed "$1"
  exit 1
}

# ─── apt ───

APT_KEEP=(-o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)
APT_COMMON=(-o DPkg::Lock::Timeout=60 -o Acquire::Retries=2 -o Acquire::http::Timeout=30)

apt_as_root() {
  sudo env LC_ALL=C DEBIAN_FRONTEND=noninteractive APT_LISTCHANGES_FRONTEND=none NEEDRESTART_MODE=l "$@"
}

# Why the lists could not be fetched, from apt's own lines. When one place
# answered and another did not, the connection is not the trouble.
lists_trouble() {
  if grep -Eq 'Could not get lock|Unable to acquire|Unable to lock' <<< "$1"; then
    echo busy
  elif grep -Eq '^(Hit|Get):' <<< "$1" || grep -Eq 'The list of sources could not be read|Malformed' <<< "$1"; then
    echo source
  else
    echo offline
  fi
}

# Answers nothing, or the word from lists_trouble and a failure.
# Error-Mode=any: without it apt calls a list it could not fetch a warning and
# succeeds, and "nothing to update" would be said with no connection at all.
refresh_lists() {
  local out
  if out="$(apt_as_root timeout "${HS_LISTS_TIMEOUT:-180}" apt-get update -q \
      "${APT_COMMON[@]}" -o APT::Update::Error-Mode=any 2>&1)"; then
    return 0
  fi
  log "${out}"
  lists_trouble "${out}"
  return 1
}

# "Inst name [old] (new ...)" for each package, a new one without "[old]".
plan_packages() {
  apt_as_root timeout 120 apt-get -s upgrade --with-new-pkgs "${APT_COMMON[@]}" 2>/dev/null
}

# What is left to download, in bytes: the third field of each --print-uris line.
plan_bytes() {
  apt_as_root timeout 120 apt-get upgrade --with-new-pkgs -y --print-uris "${APT_COMMON[@]}" 2>/dev/null \
    | awk "/^'/ { sum += \$3 } END { printf \"%d\", sum }"
}

# The room installing needs, in KB, whatever is downloaded already: each
# package's size once more, since new files lie beside the old ones while they
# are swapped, and all of a package that was not there before.
# Never `--assume-no` for apt's own sum: with nothing to ask, it installs.
plan_install_kb() {
  local wanted new
  wanted="$(sed -n 's/^Inst \([^ ]*\) \(\[[^]]*\] \)\{0,1\}(\([^ ]*\).*/\1=\3/p')"
  new="$1"
  [ -n "${wanted}" ] || { echo 0; return; }
  # Package names and versions hold no spaces.
  # shellcheck disable=SC2086
  LC_ALL=C apt-cache show --no-all-versions ${wanted} 2>/dev/null | awk -v new=" ${new} " '
    /^Package: / { name = $2 }
    /^Size: / { sum += $2 / 1024 }
    /^Installed-Size: / { if (index(new, " " name " ")) sum += $2 }
    END { printf "%d", sum }'
}

packages_json() {
  awk '
    function clean(s) { gsub(/[^A-Za-z0-9.:+~_-]/, "", s); return s }
    /^Inst / {
      from = ""; to = ""
      if ($3 ~ /^\[/) { from = clean($3); to = clean($4) } else { to = clean($3) }
      printf "%s{\"name\":\"%s\",\"from\":\"%s\",\"to\":\"%s\"}", sep, clean($2), from, to
      sep = ","
    }'
}

count_lines() { grep -c "$1" || true; }

# ─── The boot files ───

# Pi 5 and Pi 4 (with everything older) each start their own kernel file.
boot_names() {
  case "$(uname -r)" in
    *-rpi-v8) FLAVOUR="rpi-v8" KERNEL="kernel8.img" INITRD="initramfs8" ;;
    *-rpi-2712) FLAVOUR="rpi-2712" KERNEL="kernel_2712.img" INITRD="initramfs_2712" ;;
    *) return 1 ;;
  esac
}

newest_kernel() {
  ls "${KERNEL_DIR}" 2>/dev/null | sed -n "s/^vmlinuz-\(.*-${FLAVOUR}\)\$/\1/p" | sort -V | tail -n 1
}

on_trial_start() { grep -qw -- "${TRY_WORD}" "${CMDLINE_PATH}" 2>/dev/null; }

# A kernel and its build, so one put out again under the same version counts
# as another one.
kernel_id() { printf '%s %s' "$1" "$(cksum < "${KERNEL_DIR}/vmlinuz-$1" 2>/dev/null | tr ' ' '-')"; }

# Once can be a plug pulled at the wrong moment. Twice is the kernel.
failed_starts() {
  local version sum count
  read -r version sum count < "${FAILED_KERNEL_FILE}" 2>/dev/null || true
  if [ "${version:-} ${sum:-}" = "$(kernel_id "$1")" ]; then echo "${count:-0}"; else echo 0; fi
}

note_failed_start() {
  local times
  times=$(( $(failed_starts "$1") + 1 ))
  printf '%s %s\n' "$(kernel_id "$1")" "${times}" > "${FAILED_KERNEL_FILE}"
  echo "${times}"
}

# config.txt as its owner wrote it, without what this file added.
own_config() {
  sed -e "/^${BLOCK_START}/,/^${BLOCK_END}/d" -e 's/^#hs-update#//' "${BOOT_DIR}/config.txt" | awk 1
}

config_points_at_old() { grep -q "^${BLOCK_START}" "${BOOT_DIR}/config.txt" 2>/dev/null; }

# config_for <folder> [extra line]...
# auto_initramfs is set aside: with a folder prefix it has looked in the wrong
# place in several firmware versions, so the file is named instead.
config_for() {
  local dir="$1" line
  shift
  own_config | sed 's/^\([[:space:]]*auto_initramfs=.*\)$/#hs-update#\1/'
  printf '%s (taken out again when the update is finished)\n[all]\n' "${BLOCK_START}"
  printf 'os_prefix=%s/\nkernel=%s\ninitramfs %s followkernel\n' "${dir}" "${KERNEL}" "${INITRD}"
  for line in "$@"; do printf '%s\n' "${line}"; done
  printf '%s\n' "${BLOCK_END}"
}

# A whole new file, on the disk, and then the rename: config.txt is never half
# written at any moment the power could go.
write_boot_file() {
  local target="${BOOT_DIR}/$1"
  sudo tee "${target}.hs-new" >/dev/null || return 1
  sync
  sudo mv -f "${target}.hs-new" "${target}" || return 1
  sync
}

use_own_config() {
  local text
  text="$(own_config)"
  [ -n "${text}" ] || return 1
  printf '%s\n' "${text}" | write_boot_file config.txt
}

# copy_boot_files <folder> [words to add to the command line]
# Everything the firmware takes from a prefix folder. Checked afterwards,
# because it quietly uses the normal files when one is missing.
copy_boot_files() {
  local dir="${BOOT_DIR}/$1" words="${2:-}" cmdline
  sudo rm -rf "${dir}" "${dir}.hs-new"
  sudo mkdir -p "${dir}.hs-new" || return 1
  sudo cp "${BOOT_DIR}/${KERNEL}" "${BOOT_DIR}/${INITRD}" "${BOOT_DIR}"/*.dtb "${dir}.hs-new/" || return 1
  sudo cp -r "${BOOT_DIR}/overlays" "${dir}.hs-new/" || return 1
  cmdline="$(head -n 1 "${BOOT_DIR}/cmdline.txt")"
  [ -n "${cmdline}" ] || return 1
  printf '%s\n' "${cmdline}${words:+ ${words}}" | sudo tee "${dir}.hs-new/cmdline.txt" >/dev/null || return 1
  sync
  sudo mv "${dir}.hs-new" "${dir}" || return 1
  sync
  same_boot_files "$1" && [ -s "${dir}/overlays/README" ] && [ -s "${dir}/cmdline.txt" ]
}

copy_sums() {
  ( cd "${BOOT_DIR}/${OLD_DIR}" && cksum "${KERNEL}" "${INITRD}" ./*.dtb cmdline.txt ) 2>/dev/null
}

# The copy to go back to is still whole, and of the kernel that is running.
old_copy_is_good() {
  local note="${BOOT_DIR}/${OLD_DIR}/${OLD_NOTE}"
  [ -s "${note}" ] && [ "$(cat "${note}")" = "$(uname -r)"$'\n'"$(copy_sums)" ]
}

# From here a plain start uses the files that work now. Done before anything
# is installed or repaired: a repair can write a new kernel too.
protect_boot() {
  config_points_at_old && return 0
  copy_boot_files "${OLD_DIR}" || return 1
  printf '%s\n%s\n' "$(uname -r)" "$(copy_sums)" | sudo tee "${BOOT_DIR}/${OLD_DIR}/${OLD_NOTE}" >/dev/null || return 1
  sync
  old_copy_is_good || return 1
  config_for "${OLD_DIR}" | write_boot_file config.txt
}

# True when the folder holds the same kernel, initramfs, device trees and
# overlays as the normal place.
same_boot_files() {
  local dir="${BOOT_DIR}/$1" file
  for file in "${BOOT_DIR}/${KERNEL}" "${BOOT_DIR}/${INITRD}" "${BOOT_DIR}"/*.dtb; do
    cmp -s "${file}" "${dir}/$(basename "${file}")" || return 1
  done
  diff -rq "${BOOT_DIR}/overlays" "${dir}/overlays" >/dev/null 2>&1
}

# The kernel in <folder> ("." for the normal place) is the installed <version>.
holds_kernel() {
  cmp -s "${BOOT_DIR}/$1/${KERNEL}" "${KERNEL_DIR}/vmlinuz-$2"
}

# The normal boot files are the kernel that is running: same version, and the
# same build of it where the kernel says which it is.
boot_files_are_running() {
  local built
  holds_kernel . "$(uname -r)" || return 1
  built="$(dpkg-query -W -f='${Version}' "linux-image-$(uname -r)" 2>/dev/null | sed 's/+b[0-9]*$//')"
  case "$(uname -v)" in
    *" Debian "*) [ -z "${built}" ] || grep -qF " ${built} " <<< "$(uname -v) " ;;
  esac
}

# The newest kernel when it is installed, is not the one in use, and has not
# failed here twice. After a start that went wrong, and after an update over
# SSH while the copy is in use, nothing else would ever start it.
waiting_kernel() {
  local newest
  config_points_at_old || return 1
  newest="$(newest_kernel)"
  [ -n "${newest}" ] && holds_kernel . "${newest}" || return 1
  same_boot_files "${OLD_DIR}" && return 1
  [ "$(failed_starts "${newest}")" -lt 2 ] || return 1
  echo "${newest}"
}

# A start set up by hand is left alone: with a kernel, folder or include of the
# owner's own there is no telling what the lines added here would do to it.
boot_is_ordinary() {
  boot_names || return 1
  [ -s "${BOOT_DIR}/config.txt" ] && [ -s "${BOOT_DIR}/${KERNEL}" ] && [ -s "${BOOT_DIR}/${INITRD}" ] || return 1
  [ ! -e "${BOOT_DIR}/autoboot.txt" ] || return 1
  if [ -e "${BOOT_DIR}/tryboot.txt" ] && ! grep -q "^${BLOCK_START}" "${BOOT_DIR}/tryboot.txt"; then return 1; fi
  # Here-strings, not pipes: under pipefail a grep -q that stops reading early
  # can make a match look like none.
  ! grep -Eq '^[[:space:]]*(kernel|os_prefix|overlay_prefix|cmdline|device_tree|ramfsfile|ramfsaddr)=|^[[:space:]]*(initramfs|include)[[:space:]]' <<< "$(own_config)"
}

free_kb() { df --output=avail -k "$1" 2>/dev/null | tail -n 1 | tr -d ' '; }

# need_space <folder> <kb> <reason>
need_space() {
  local free
  free="$(free_kb "$1")"
  [ -n "${free}" ] || return 0
  [ "${free}" -ge "$2" ] && return 0
  S_NEED_KB="$2" S_FREE_KB="${free}"
  give_up "$3"
}

# ─── Running apt with progress ───

# follow_apt <stage> <apt arguments>...
# apt reports on its own output ("dlstatus:" and "pmstatus:" lines): sudo closes
# any other channel. Everything else goes to the log. Answers apt's exit code,
# or 200 when the person stopped it.
follow_apt() {
  local stage="$1" line rc=1 status pct written=-1
  shift
  while :; do
    IFS= read -r -t 2 line
    status=$?
    if [ "${stage}" = "download" ] && [ -e "${STOP_FILE}" ]; then
      sudo pkill -TERM -f '[H]omeScreens::Stage=download' 2>/dev/null
      return 200
    fi
    if [ "${status}" -gt 128 ]; then continue; fi
    if [ "${status}" -ne 0 ]; then break; fi
    case "${line}" in
      hs-exit:*) rc="${line#hs-exit:}"; break ;;
      dlstatus:*|pmstatus:*)
        pct="$(printf '%s' "${line}" | cut -d: -f3)"
        pct="${pct%%.*}"
        case "${pct}" in ''|*[!0-9]*) ;; *) S_PCT="${pct}" ;; esac
        ;;
      "Setting up "*)
        S_DONE=$(( S_DONE + 1 ))
        log "${line}"
        ;;
      *) log "${line}" ;;
    esac
    # A file written a few hundred times over an update, not once a line.
    if [ "$(( S_PCT * 1000 + S_DONE ))" -ne "${written}" ]; then
      written=$(( S_PCT * 1000 + S_DONE ))
      write_state
    fi
  done < <("$@" 2>&1; echo "hs-exit:$?")
  return "${rc}"
}

# ─── Actions ───

# Network cards that are really there, by name.
network_cards() {
  local card names=""
  for card in "${NET_DIR}"/*; do
    [ -e "${card}/device" ] && names="${names:+${names},}$(basename "${card}")"
  done
  printf '%s' "${names}"
}

action_check() {
  local why plan packages count bytes kernel
  if ! why="$(refresh_lists)"; then
    fail_json "${why:-offline}"
    return 1
  fi
  if ! plan="$(plan_packages)"; then
    fail_json unfinished
    return 1
  fi
  packages="$(packages_json <<< "${plan}")"
  count="$(count_lines '^Inst [^ ]* \[' <<< "${plan}")"
  bytes="$(plan_bytes)"
  # One that only waits for its start is an update too.
  if [ "${count:-0}" -eq 0 ] && boot_names && kernel="$(waiting_kernel)"; then
    count=1
    packages="${packages:+${packages},}{\"name\":\"linux-image\",\"from\":\"$(uname -r)\",\"to\":\"${kernel}\"}"
  fi
  printf '{"ok":true,"count":%s,"bytes":%s,"packages":[%s]}\n' "${count:-0}" "${bytes:-0}" "${packages}"
}

action_start() {
  # Without a unit of its own the update would be a child of the hub, and die
  # with it halfway through when the hub restarts. There is no second way.
  command -v systemd-run >/dev/null 2>&1 || { fail_json no-systemd; return 1; }
  if systemctl is-active --quiet "${UNIT}" 2>/dev/null; then
    fail_json running
    return 1
  fi
  if [ -n "$(systemctl list-units --no-legend --state=active,activating 'home-screens-finalize-*' 2>/dev/null)" ]; then
    fail_json app-update
    return 1
  fi
  rm -f "${STOP_FILE}"
  if sudo -n systemd-run --quiet --collect --unit="${UNIT}" \
      --property="User=$(id -un)" --property=KillMode=process --property=SendSIGKILL=no \
      bash "${APP_DIR}/scripts/system-update.sh" run >/dev/null 2>&1; then
    echo '{"ok":true}'
  else
    fail_json no-systemd
    return 1
  fi
}

action_stop() {
  load_state || { fail_json not-running; return 1; }
  case "${S_STAGE}" in
    prepare|download) ;;
    *) fail_json too-late; return 1 ;;
  esac
  touch "${STOP_FILE}" || { fail_json too-late; return 1; }
  # Installing may have begun since the record was read. It looks for the file
  # after saying so, and this looks at the record after making the file, so one
  # of the two always sees the other.
  load_state
  case "${S_STAGE}" in
    prepare|download|finished) ;;
    *)
      if [ -e "${STOP_FILE}" ]; then
        rm -f "${STOP_FILE}"
        fail_json too-late
        return 1
      fi
      ;;
  esac
  echo '{"ok":true}'
}

stop_if_asked() {
  [ -e "${STOP_FILE}" ] || return 0
  rm -f "${STOP_FILE}"
  give_up stopped
}

# Another installer is at work. Its packages look half done until it is through.
packages_are_busy() {
  local inode
  inode="$(sudo ls -i "${DPKG_LOCK}" 2>/dev/null | awk '{ print $1 }')"
  [ -n "${inode}" ] && grep -q ":${inode} " "${LOCKS_PATH}" 2>/dev/null
}

# Nothing half done, and no package waiting for another.
packages_are_whole() {
  [ -z "$(2>/dev/null sudo dpkg --audit)" ] && apt_as_root apt-get check -qq -o Debug::NoLocking=1 "${APT_COMMON[@]}" >> "${LOG_FILE}" 2>&1
}

# The downloaded files behind a plan, by the names apt gives them.
plan_files() {
  sed -nE 's/^Inst ([^ :]+)(:[^ ]+)? (\[[^]]*\] )?\(([^ ]+) .*\[([a-z0-9-]+)\]\).*/\1_\4_\5.deb/p' | sed 's/:/%3a/g'
}

# Take out the packages a finished plan brought, and no others. apt's own
# setting for this passes over what an earlier step downloaded, which is all
# of them here.
let_go_of_downloads() {
  local file
  while IFS= read -r file; do
    sudo rm -f "${ARCHIVES_DIR}/${file}" || true
  done < <(plan_files)
}

# Finish what an install cut short left behind. `dpkg --configure -a` alone
# cannot when one of two packages that go together is missing its other half.
repair_packages() {
  local plan
  apt_as_root dpkg --configure -a --force-confdef --force-confold >> "${LOG_FILE}" 2>&1 || log "dpkg could not finish by itself"
  packages_are_whole && return 0
  plan="$(apt_as_root apt-get -s -f install "${APT_COMMON[@]}" 2>> "${LOG_FILE}")" || return 1
  grep -q '^Remv ' <<< "${plan}" && return 1
  apt_as_root apt-get -f install -y "${APT_KEEP[@]}" "${APT_COMMON[@]}" >> "${LOG_FILE}" 2>&1 || return 1
  packages_are_whole || return 1
  let_go_of_downloads <<< "${plan}"
}

action_run() {
  local unfinished=false repaired=false why plan bytes fresh install_kb boot_kb copies rc new_kernel
  # An install that did not reach its end is finished now, even when apt has
  # nothing left to download.
  if load_state && [ "${S_TOUCHED}" = "true" ] && [ "${S_RESULT}" != "ok" ] && [ "${S_RESULT}" != "went-back" ]; then
    unfinished=true
  fi
  S_STARTED="$(now)" S_FINISHED="" S_RESULT="" S_REASON="" S_BOOT="$(boot_id)"
  S_COUNT=0 S_TOTAL=0 S_BYTES=0 S_NEED_KB=0 S_FREE_KB=0 S_TRIAL=false
  S_TOUCHED="${unfinished}" S_AGAIN="${unfinished}" S_BEAT=false S_NETS="$(network_cards)"
  S_WALL=false
  pgrep -x chromium >/dev/null 2>&1 && S_WALL=true
  rm -f "${BEAT_FILE}"
  : > "${LOG_FILE}"
  set_stage prepare

  # A trial start nobody finished. The next start is on the copy again.
  on_trial_start && give_up restart-first
  boot_is_ordinary || give_up unusual-boot
  # The copy to go back to has to be of the kernel that is running, which is
  # the only one known to work. A newer one already waiting for a restart
  # has not shown that yet.
  if config_points_at_old; then
    old_copy_is_good || give_up unusual-boot
  else
    boot_files_are_running || give_up restart-first
  fi

  for _ in $(seq 30); do
    packages_are_busy || break
    stop_if_asked
    sleep 2
  done
  packages_are_busy && give_up busy
  why="$(refresh_lists)" || give_up "${why:-offline}"

  copies=2
  config_points_at_old && copies=1
  boot_kb="$(du -ck "${BOOT_DIR}/${KERNEL}" "${BOOT_DIR}/${INITRD}" "${BOOT_DIR}"/*.dtb "${BOOT_DIR}/overlays" 2>/dev/null | tail -n 1 | cut -f1)"
  need_space "${BOOT_DIR}" "$(( ${boot_kb:-40960} * copies + 30720 ))" boot-space

  if [ "${unfinished}" = "true" ] || ! packages_are_whole; then
    need_space / 307200 space
    set_stage repair
    stop_if_asked
    trap '' TERM HUP INT
    protect_boot || give_up boot-copy
    S_TOUCHED=true
    write_state
    if ! repair_packages; then
      # Broken before we came. Leave the start of the Pi as we found it.
      if [ "${unfinished}" = "false" ] && same_boot_files "${OLD_DIR}" && use_own_config; then
        sudo rm -rf "${BOOT_DIR:?}/${OLD_DIR}"
        S_TOUCHED=false
      fi
      give_up broken-package
    fi
    trap - TERM HUP INT
    repaired=true
    set_stage prepare
  fi

  plan="$(plan_packages)" || give_up unfinished
  grep -q '^Remv ' <<< "${plan}" && give_up would-remove
  S_COUNT="$(count_lines '^Inst [^ ]* \[' <<< "${plan}")"
  S_TOTAL="$(count_lines '^Inst ' <<< "${plan}")"
  bytes="$(plan_bytes)"
  S_BYTES="${bytes:-0}"
  if [ "${S_TOTAL}" -eq 0 ] && [ "${repaired}" = "false" ]; then
    if waiting_kernel >/dev/null; then
      S_COUNT=1
    else
      finish ok nothing
      return 0
    fi
  fi

  # Room for the download, for installing, and a margin.
  fresh="$(sed -n 's/^Inst \([^ ]*\) (.*/\1/p' <<< "${plan}" | tr '\n' ' ')"
  install_kb="$(plan_install_kb "${fresh}" <<< "${plan}")"
  [ "${install_kb:-0}" -gt 0 ] || install_kb=$(( S_BYTES * 2 / 1024 ))
  need_space / "$(( S_BYTES / 1024 + install_kb + 153600 ))" space
  stop_if_asked

  set_stage download
  follow_apt download apt_as_root timeout "${HS_DOWNLOAD_TIMEOUT:-3600}" apt-get upgrade --with-new-pkgs \
    --download-only -y "${APT_COMMON[@]}" -o APT::Status-Fd=1 -o HomeScreens::Stage=download
  rc=$?
  stop_if_asked
  [ "${rc}" -eq 0 ] || give_up download
  # Whether the hub can vouch for the wall. If it never does now, its word is
  # not waited for after the restart.
  for _ in 1 2 3 4 5; do
    if [ "${S_WALL}" = "false" ] || [ -e "${BEAT_FILE}" ]; then break; fi
    sleep 2
  done
  [ -e "${BEAT_FILE}" ] && S_BEAT=true

  # The stage first, which ends Stop, and then one last look for it.
  set_stage install
  stop_if_asked
  # From here on nothing may end this script but the install itself. apt
  # inherits it, so a stray stop signal does not reach dpkg either.
  trap '' TERM HUP INT
  protect_boot || give_up boot-copy
  S_TOUCHED=true
  write_state
  sync
  follow_apt install apt_as_root apt-get upgrade --with-new-pkgs -y "${APT_KEEP[@]}" "${APT_COMMON[@]}" \
    -o APT::Status-Fd=1 \
    || give_up install

  # Never restart on something half done.
  packages_are_whole || give_up install
  let_go_of_downloads <<< "${plan}"
  new_kernel="$(newest_kernel)"
  if [ -z "${new_kernel}" ] || ! holds_kernel . "${new_kernel}" \
    || ! cmp -s "${BOOT_DIR}/${INITRD}" "${KERNEL_DIR}/initrd.img-${new_kernel}"; then
    log "The files in ${BOOT_DIR} are not those of kernel ${new_kernel:-unknown}"
    give_up boot-files
  fi

  if same_boot_files "${OLD_DIR}"; then
    use_own_config || give_up boot-files
  elif [ "$(failed_starts "${new_kernel}")" -ge 2 ]; then
    log "Kernel ${new_kernel} did not start here twice; staying on $(uname -r)"
  else
    # kernel_watchdog_timeout restarts a Pi whose kernel freezes, panic one
    # whose kernel crashes. Both were needed on a real Pi 4.
    copy_boot_files "${TRY_DIR}" "panic=10 ${TRY_WORD}" || give_up boot-files
    config_for "${TRY_DIR}" kernel_watchdog_timeout=60 | write_boot_file tryboot.txt || give_up boot-files
    S_TRIAL=true
  fi
  install_settle_unit || give_up boot-files
  # After a restart nobody wrote down, the page would offer to finish an
  # update that is finished.
  if ! set_stage restart; then
    log "The record could not be written, so the Pi was not restarted"
    give_up install
  fi
  sync
  if [ "${S_TRIAL}" = "true" ]; then
    sudo reboot '0 tryboot'
  else
    sudo reboot
  fi
}

install_settle_unit() {
  sudo tee "${UNIT_DIR}/${SETTLE_UNIT}.service" >/dev/null <<EOF_UNIT || return 1
[Unit]
Description=Home Screens: finish the Raspberry Pi update
After=network.target

[Service]
User=$(id -un)
ExecStart=/bin/bash ${APP_DIR}/scripts/system-update.sh settle

[Install]
WantedBy=multi-user.target
EOF_UNIT
  sudo systemctl daemon-reload && sudo systemctl enable "${SETTLE_UNIT}" >/dev/null 2>&1
}

remove_settle_unit() {
  sudo systemctl disable "${SETTLE_UNIT}" >/dev/null 2>&1
  sudo rm -f "${UNIT_DIR}/${SETTLE_UNIT}.service"
  sudo systemctl daemon-reload >/dev/null 2>&1
}

# Home Screens answers, every network card is still there, and the wall is
# back if there was one before. The cards and not the connection: a router
# that is off says nothing about the kernel.
BEAT_SEEN=false BEATS_MISSED=0
all_is_well() {
  local card
  [ "$(curl -s -o /dev/null --max-time 5 -w '%{http_code}' "http://localhost:${PORT}/api/health" 2>/dev/null)" = "200" ] || return 1
  for card in ${S_NETS//,/ }; do
    [ -e "${NET_DIR}/${card}" ] || return 1
  done
  [ "${S_WALL}" != "true" ] || pgrep -x chromium >/dev/null 2>&1 || return 1
  [ "${S_BEAT}" = "true" ] || return 0
  if [ -e "${BEAT_FILE}" ]; then
    rm -f "${BEAT_FILE}"
    BEAT_SEEN=true BEATS_MISSED=0
  else
    BEATS_MISSED=$(( BEATS_MISSED + 1 ))
  fi
  [ "${BEAT_SEEN}" = "true" ] && [ "${BEATS_MISSED}" -le 10 ]
}

# Everything this script put in the boot folder. config.txt has to be the
# owner's own by now.
clear_boot_folder() {
  sudo rm -rf "${BOOT_DIR}/tryboot.txt" "${BOOT_DIR:?}/${TRY_DIR}" "${BOOT_DIR:?}/${OLD_DIR}"
  rm -f "${FAILED_KERNEL_FILE}" "${BEAT_FILE}"
}

action_settle() {
  local attempt=0 good=0 times newest
  load_state || true
  # Started by hand before the restart happened.
  if [ -n "${S_BOOT}" ] && [ "$(boot_id)" = "${S_BOOT}" ]; then return 0; fi
  boot_names || true

  # The command line says for certain that this is the trial, whatever the
  # record got to say.
  if on_trial_start; then
    S_TRIAL=true S_TOUCHED=true S_RESULT="" S_REASON="" S_FINISHED=""
  else
    case "${S_STAGE}" in restart|verify) ;; *) remove_settle_unit; return 0 ;; esac

    if [ "${S_TRIAL}" != "true" ]; then
      finish ok
      if ! config_points_at_old; then sudo rm -rf "${BOOT_DIR:?}/${OLD_DIR}"; fi
      remove_settle_unit
      return 0
    fi

    # config.txt is given back only after the trial has passed, so the power
    # went while tidying up.
    if ! config_points_at_old; then
      clear_boot_folder
      finish ok
      remove_settle_unit
      return 0
    fi

    # The trial ended in a crash, a freeze, a power cut, or the restart below.
    # config.txt goes on using the copy: the package system believes the new
    # kernel is in use and may write its files to the normal place again.
    newest="$(newest_kernel)"
    times="$(note_failed_start "${newest}")"
    sudo rm -rf "${BOOT_DIR}/tryboot.txt" "${BOOT_DIR:?}/${TRY_DIR}"
    if [ "${times}" -lt 2 ]; then finish went-back once; else finish went-back; fi
    remove_settle_unit
    return 0
  fi

  rm -f "${BEAT_FILE}"
  set_stage verify
  while [ "${attempt}" -lt "${HS_SETTLE_ATTEMPTS:-180}" ] && [ "${SECONDS}" -lt 600 ]; do
    if all_is_well; then good=$(( good + 1 )); else good=0; fi
    # A minute of it, not one lucky look.
    if [ "${good}" -ge "${HS_SETTLE_GOOD:-30}" ]; then
      # The normal files are the ones just tried. config.txt first: until it
      # is back, every start still needs the copy.
      if use_own_config; then
        clear_boot_folder
        finish ok
        remove_settle_unit
        return 0
      fi
    fi
    sleep "${HS_SETTLE_SLEEP:-2}"
    attempt=$(( attempt + 1 ))
  done
  log "Home Screens did not come back on kernel $(uname -r); restarting on the one before"
  sync
  sudo reboot
}

mkdir -p "${DATA_DIR}" 2>/dev/null || true
case "${1:-}" in
  check) action_check ;;
  start) action_start ;;
  run) action_run ;;
  stop) action_stop ;;
  settle) action_settle ;;
  *)
    echo "Usage: system-update.sh {check|start|run|stop|settle}" >&2
    exit 2
    ;;
esac
