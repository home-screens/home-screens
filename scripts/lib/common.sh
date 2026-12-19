#!/usr/bin/env bash
# scripts/lib/common.sh: shared functions for Home Screens install/upgrade/deploy scripts.
# Source this file; do not execute directly.
[[ -n "${_COMMON_SH_LOADED:-}" ]] && return 0; _COMMON_SH_LOADED=1

# --- Non-interactive mode ---
NON_INTERACTIVE="${NON_INTERACTIVE:-false}"

# --- Colors ---
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
DIM='\033[2m'
NC='\033[0m'

# --- Port ---
# hs_read_port <app_dir>
# Prints the port saved in <app_dir>/data/port.conf, or 3000 when the file is
# missing, empty or holds anything but digits.
#
# The hub launcher and the power agent run with no lib/ beside them and carry
# their own copy of this check. deploy.sh checks the value in place: it reads
# the file on another machine.
hs_read_port() {
  local app_dir="${1:-}" port=""
  if [ -n "${app_dir}" ] && [ -f "${app_dir}/data/port.conf" ]; then
    port=$(tr -d '[:space:]' < "${app_dir}/data/port.conf")
  fi
  if [[ "${port}" =~ ^[0-9]+$ ]]; then
    printf '%s\n' "${port}"
  else
    printf '3000\n'
  fi
}

# Precedence: PORT env var > data/port.conf > 3000
if [ -z "${PORT:-}" ]; then
  PORT="$(hs_read_port "${APP_DIR:-}")"
fi

# --- Logging ---
info()  { echo -e "${GREEN}[*]${NC} $1"; }
warn()  { echo -e "${YELLOW}[!]${NC} $1"; }
error() { echo -e "${RED}[x]${NC} $1"; exit 1; }
step()  { echo -e "\n${GREEN}==>${NC} $1"; }

setup_logging() {
  # Tee all stdout/stderr to a log file so users can share it when debugging.
  # Call once, early in the script, before any meaningful output.
  LOGFILE="${HOME}/home-screens-install.log"
  if : > "${LOGFILE}" 2>/dev/null; then
    exec > >(tee -a "${LOGFILE}") 2>&1
  else
    warn "Could not create log file at ${LOGFILE}: continuing without file log"
    LOGFILE=""
  fi
  local os_name
  os_name=$(. /etc/os-release 2>/dev/null && echo "${PRETTY_NAME:-}" || uname -s)
  echo "Home Screens install: $(date '+%Y-%m-%d %H:%M:%S %Z')"
  echo "System: $(uname -m), ${os_name:-$(uname -s)}"
  if command -v free &>/dev/null; then
    echo "Memory: $(free -h 2>/dev/null | awk '/^Mem:/{print $2" total"}')"
  fi
  echo "---"
}

# --- Preflight checks ---

check_arch() {
  if [ "$(uname -m)" != "aarch64" ]; then
    if [ "$(uname -m)" = "armv7l" ]; then
      error "32-bit Raspberry Pi OS detected. Home Screens requires 64-bit (aarch64)."
    fi
    warn "This doesn't look like a Raspberry Pi ($(uname -m)). Continuing anyway..."
  fi
}

check_not_root() {
  if [ "$(id -u)" -eq 0 ]; then
    error "Don't run this script as root. It will use sudo when needed."
  fi
}

ensure_tty() {
  # Reattach stdin to the terminal for interactive prompts
  # (needed when piped or redirected).
  if [ "${NON_INTERACTIVE}" = "true" ]; then
    return 0
  fi
  if [ ! -t 0 ]; then
    exec < /dev/tty
  fi
}

# --- Node.js ---

install_node() {
  local node_major="${1:-22}"
  if command -v node &>/dev/null; then
    local current_node
    current_node=$(node -v | sed 's/v//' | cut -d. -f1)
    if [ "${current_node}" -ge "${node_major}" ]; then
      info "Node.js $(node -v) already installed, skipping."
    else
      warn "Node.js $(node -v) is too old. Installing Node.js ${node_major}..."
      curl -fsSL "https://deb.nodesource.com/setup_${node_major}.x" | sudo -E bash -
      sudo apt-get install -y -qq nodejs
    fi
  else
    info "Installing Node.js ${node_major}..."
    curl -fsSL "https://deb.nodesource.com/setup_${node_major}.x" | sudo -E bash -
    sudo apt-get install -y -qq nodejs
  fi
  info "Node $(node -v) / npm $(npm -v)"
}

ensure_npm_floor() {
  # Raise npm to the minimum version in engines.npm, and never lower it.
  # Node 22 bundles npm 10, which ignores the cpu/os fields on optional
  # dependencies and so installs every platform's prebuilt binaries: about
  # 114 extra packages of ARM, s390x and BSD builds this Pi will never run.
  # npm 11 filters them to the host platform. npm 11.6.2 in turn drops nested
  # entries for transitive optional deps when it rewrites package-lock.json,
  # so the floor is 11.6.3. .npmrc sets engine-strict=true, so an npm below
  # the floor also makes every install a hard failure.
  # Usage: ensure_npm_floor <app_dir>
  local app_dir="${1:?ensure_npm_floor: app dir required}"
  local floor current
  floor=$( (cd "${app_dir}" && node -p "(require('./package.json').engines || {}).npm || ''") 2>/dev/null || true)
  # engines.npm is a range (">=11.6.3"); the floor is its version part.
  floor="${floor#*=}"
  floor="${floor#[\^~>]}"
  if [ -z "${floor}" ] || [ "${floor}" = "undefined" ]; then
    return 0
  fi
  current=$(npm --version 2>/dev/null || true)
  if [ -n "${current}" ] && node -e '
    const part = (s) => s.split(".").map(Number);
    const [a, b] = [part(process.argv[1]), part(process.argv[2])];
    for (let i = 0; i < 3; i++) {
      const [x, y] = [a[i] || 0, b[i] || 0];
      if (x !== y) process.exit(x > y ? 0 : 1);
    }
    process.exit(0);
  ' "${current}" "${floor}" 2>/dev/null; then
    return 0
  fi
  info "Updating npm ${current:-not found} -> ${floor} (minimum required by package.json)..."
  sudo npm install -g "npm@${floor}"
  info "npm $(npm --version) installed."
}

# --- Release download ---

# hs_download_release <repo> <tag> <dest_dir>
# Downloads the release file for <tag> into <dest_dir> and checks it against
# the checksum published beside it. Prints the path of the downloaded file on
# stdout. On failure it prints exactly one plain sentence on stderr, removes
# what it downloaded and returns non-zero; the sentence is ready to show to a
# person. The status says which kind of failure it was, for a caller that has
# its own words for each: 2 GitHub could not be reached, 3 GitHub does not
# have the file, 4 the file did not match its checksum, 1 anything else.
#
# Every release publishes a checksum, so a download with nothing to check
# against is refused like one that does not match: it may not be the file
# that was released.
#
# stdout carries only the path, so anything meant for a person to watch goes
# to file descriptor 3 when the caller has opened it: curl's progress, and
# the output of hs_download_release_note when the caller defines that
# function. It is called with checksum-start or checksum-ok.
#
# HS_GITHUB_DOWNLOAD_BASE lets a test rig serve releases to a real device;
# the app's version check honours HS_GITHUB_API_BASE the same way.
#
# The body runs in a subshell, so nothing here (the open descriptor, the
# shell options) reaches the caller.
hs_download_release() (
  set +e
  repo="$1" tag="$2" dest_dir="$3"
  asset_name="home-screens-${tag}.tar.gz"
  checksum_name="${asset_name}.sha256"
  base="${HS_GITHUB_DOWNLOAD_BASE:-https://github.com}/${repo}/releases/download/${tag}"
  # Nobody watching: progress goes nowhere.
  { : >&3; } 2>/dev/null || exec 3>/dev/null

  note() {
    if type -t hs_download_release_note >/dev/null; then
      hs_download_release_note "$1" >&3 2>&3
    fi
    return 0
  }

  # Check that the file is there before committing to the download. Only a
  # 404 means it is missing. A device that cannot reach GitHub (no network,
  # DNS, a clock too far off for TLS, the 10 s limit) used to be told "not
  # found" too, which sent people looking for a release that was there all
  # along, so curl's own reason goes along with that message.
  head_err=$(mktemp)
  head_exit=0
  head_status=$(curl -sSL --head --max-time 10 -o /dev/null -w '%{http_code}' "${base}/${asset_name}" 2>"${head_err}") || head_exit=$?
  head_reason=$(tr '\r\n' '  ' <"${head_err}" | sed -e 's/ *$//')
  rm -f "${head_err}"
  head_error=""
  head_fail=1
  if [ "${head_exit}" -ne 0 ]; then
    head_fail=2
    head_error="This device could not reach GitHub to download ${tag}. Check its internet connection and try again."
    [ -z "${head_reason}" ] || head_error="${head_error} (${head_reason})"
  elif [ "${head_status}" = "404" ]; then
    head_fail=3
    head_error="GitHub does not have the download for ${tag} (${asset_name})."
  elif [[ "${head_status}" != 2?? ]]; then
    head_error="GitHub could not send the download for ${tag} right now (error ${head_status}). Try again in a few minutes."
  fi
  if [ -n "${head_error}" ]; then
    printf '%s\n' "${head_error}" >&2
    return "${head_fail}"
  fi

  # Download, giving up on a stall: under 1 KB/s for 60 seconds.
  if ! curl -fSL --speed-limit 1024 --speed-time 60 -o "${dest_dir}/${asset_name}" "${base}/${asset_name}" 2>&3; then
    rm -f "${dest_dir}/${asset_name}"
    printf '%s\n' "Failed to download ${asset_name}" >&2
    return 1
  fi

  if ! curl -fsSL --max-time 30 -o "${dest_dir}/${checksum_name}" "${base}/${checksum_name}" 2>/dev/null; then
    rm -f "${dest_dir}/${asset_name}" "${dest_dir}/${checksum_name}"
    printf '%s\n' "The download for ${tag} could not be checked because its checksum file (${checksum_name}) could not be downloaded. Try again in a few minutes." >&2
    return 1
  fi
  note checksum-start
  # The checksum file names the download by its bare filename, so the
  # check runs from the folder that holds both.
  if ! ( cd "${dest_dir}" && sha256sum -c "${checksum_name}" >/dev/null 2>&1 ); then
    rm -f "${dest_dir}/${asset_name}" "${dest_dir}/${checksum_name}"
    printf '%s\n' "Checksum verification failed for ${asset_name}" >&2
    return 4
  fi
  rm -f "${dest_dir}/${checksum_name}"
  note checksum-ok

  printf '%s\n' "${dest_dir}/${asset_name}"
)

# hs_validate_release_tree <dir>
# True when <dir> holds an unpacked release. Otherwise prints one sentence
# naming the first missing file on stderr and returns 1. Catches a release
# that was built wrong before it replaces a working install.
hs_validate_release_tree() {
  local dir="$1" required
  for required in server.js package.json; do
    if [ ! -f "${dir}/${required}" ]; then
      printf '%s\n' "Tarball missing required file: ${required}" >&2
      return 1
    fi
  done
  return 0
}

# --- System files ---

# hs_install_if_changed <path> <mode> <tag>
# Installs the content on stdin at <path> as root, with <mode>, when the file
# is missing or holds something else, and prints <tag> when it wrote. An
# identical file is left alone, its mtime included, so a step can run on
# every update and only its follow-ups (a daemon-reload, a cache refresh)
# need to know whether anything was written. Parent directories are created.
# Compared and written the way the setup steps always did it: trailing
# newlines are trimmed and exactly one is written.
hs_install_if_changed() {
  local path="$1" mode="$2" tag="$3" desired
  desired="$(cat)"
  if [ -f "${path}" ] && [ "$(sudo cat "${path}" 2>/dev/null)" = "${desired}" ]; then
    return 0
  fi
  sudo mkdir -p "$(dirname "${path}")"
  printf '%s\n' "${desired}" | sudo tee "${path}" > /dev/null
  sudo chmod "${mode}" "${path}"
  printf '%s\n' "${tag}"
}

# hs_render_template <template> [NAME=value]...
# Prints the template with every {{NAME}} replaced by its value. Plain text
# substitution: nothing else in the template is interpreted, so a unit file
# keeps its $TERM and %I as written. patsub_replacement (bash 5.2) would read
# an & in a value as the matched text; older bash has no such option.
hs_render_template() {
  local content pair name value
  content="$(cat "$1")"
  shift
  shopt -u patsub_replacement 2>/dev/null || true
  for pair in "$@"; do
    name="${pair%%=*}"
    value="${pair#*=}"
    content="${content//"{{${name}}}"/${value}}"
  done
  printf '%s\n' "${content}"
}

# --- Programs the kiosk session runs ---
# Brought to the archive's newest version on every install by setup-system
# (hub) and on the nightly tick by kiosk-update-privileged.sh (spoke; the
# list is copied there because that helper takes no input, and
# scripts/__tests__/kiosk-packages.test.ts keeps the copies identical). The
# newest version is what a fresh image gets, so a release is tested against
# it. wlroots follows labwc as its dependency; its package name carries the
# soname and changes between releases, so it is never named.
SYSTEM_PACKAGES="chromium labwc kanshi wlopm wlr-randr wtype"
# Programs the hub's own server runs, brought current beside SYSTEM_PACKAGES
# by setup-system (a display-only Pi runs no Node). install_node only checks
# the major version, so without this a hub keeps the Node it was installed
# with, and with it that release's time zone data: when Alberta stopped
# changing its clocks on 2026-11-01, a hub on older data put every Alberta
# event an hour late. NodeSource's repository is pinned to one major, so this
# only ever takes the newest release of the Node already there. Not a
# session program: the service restart that ends every update picks it up.
HUB_RUNTIME_PACKAGES="nodejs"
# Packages a release knows to be bad at the archive's newest version, held
# back with apt-mark until a later release takes them off this list. The
# holds setup-system placed are remembered in data/system-package-holds, so
# only those are released, never a hold a person set.
SYSTEM_PACKAGE_HOLDS=""

# --- Chromium kiosk flags ---
#
# The kiosk browser invocation is emitted or executed from four places: the
# display-only launcher (kiosk-launcher-display.sh), the hub launcher
# (kiosk-launcher-hub.sh, installed by setup-system), upgrade.sh's
# reload-browser relaunch fallback, and start-display.sh. They drift: --remote-debugging-port
# went missing from the display-only launcher, and that is the flag letting a
# deploy reload the page over CDP instead of killing and relaunching Chromium.
#
# Two lists, because one difference between the copies is legitimate rather than
# drift. CHROMIUM_KIOSK_FLAGS are safe anywhere, including a developer machine.
# CHROMIUM_KIOSK_PI_FLAGS assume the Pi's Wayland session, so start-display.sh
# deliberately omits them: --ozone-platform=wayland fails outright on a macOS or
# X11 dev box.
CHROMIUM_KIOSK_FLAGS=(
  --noerrdialogs
  --disable-infobars
  --no-first-run
  --disable-session-crashed-bubble
  --autoplay-policy=no-user-gesture-required
  --overscroll-history-navigation=0
  --remote-debugging-port=9222
  --ignore-gpu-blocklist
  --enable-zero-copy
  --num-raster-threads=2
  --force-gpu-mem-available-mb=256
)

# --kiosk is what turns off the page context menu: on a touchscreen a long
# press otherwise opens Chromium's own menu (Back, Reload, Save as, Inspect)
# and lets someone leaning on the wall leave the display. Chromium gates the
# menu on this exact switch (RenderViewContextMenuViews::Show returns early),
# and no other flag or policy covers it. Pi-only because it also forces
# fullscreen with no keyboard exit and refuses the DevTools window, neither of
# which a developer running start-display.sh wants.
CHROMIUM_KIOSK_PI_FLAGS=(
  --kiosk
  --check-for-update-interval=31536000
  --password-store=basic
  --ozone-platform=wayland
)

# Clear Chromium's crash state and purge session-restore data before a kiosk
# launch. Without the first, a hard power cut leaves Chromium showing a restore
# bubble over the kiosk; without the second, Chromium re-opens the previous
# session's app window alongside the new --app window and the duplicate tab
# silently drains the command queue.
#
# kiosk-launcher-display.sh and kiosk-launcher-hub.sh carry literal copies
# of this body because they run with no lib/ beside them.
# scripts/__tests__/chromium-flags.test.ts fails if those copies drift.
clear_chromium_crash_state() {
  local prefs="${HOME}/.config/chromium/Default/Preferences"
  if [ -f "${prefs}" ]; then
    sed -i 's/"exit_type":"[^"]*"/"exit_type":"Normal"/; s/"exited_cleanly":false/"exited_cleanly":true/' "${prefs}"
  fi
  rm -rf "${HOME}/.config/chromium/Default/Sessions" 2>/dev/null || true
}

# Turn off Chromium's "Translate this page?" bubble. The page's <html lang>
# follows settings.locale, so a Danish display on an English-UI Chromium is
# offered a translation on every load. --disable-translate stopped doing
# anything years ago and no feature flag covers this: the desktop offer is
# gated on the translate.enabled profile pref (what the TranslateEnabled
# policy sets), so seed it off before launch. Same copy rule as above:
# kiosk-launcher-display.sh and kiosk-launcher-hub.sh inline this body and
# chromium-flags.test.ts keeps them in step.
disable_chromium_translate_prompt() {
  local CHROME_PREFS="${HOME}/.config/chromium/Default/Preferences"
  if [ -f "${CHROME_PREFS}" ]; then
    python3 -c 'import json,os,sys;p=sys.argv[1];d=json.load(open(p));d.setdefault("translate",{})["enabled"]=False;t=p+".tmp";f=open(t,"w");json.dump(d,f,separators=(",",":"));f.close();os.replace(t,p)' "${CHROME_PREFS}" 2>/dev/null || true
  else
    mkdir -p "$(dirname "${CHROME_PREFS}")"
    echo '{"translate":{"enabled":false}}' > "${CHROME_PREFS}"
  fi
}

# --- Kiosk block management ---

write_kiosk_block() {
  # Idempotent write/update of the .bash_profile kiosk block.
  # Usage: write_kiosk_block <variant> <app_dir>
  #   variant: "desktop" or "lite"
  #   app_dir: absolute path to the app directory
  # Returns 0 if the block was written/updated, 1 if already current.
  local variant="${1:-desktop}"
  local app_dir="${2}"
  local profile="${HOME}/.bash_profile"
  local marker_start="# --- Home Screens Kiosk ---"
  local marker_end="# --- End Kiosk ---"

  touch "${profile}"

  # Build the block content based on variant
  local kiosk_block
  if [ "${variant}" = "lite" ]; then
    kiosk_block="${marker_start}
if [ \"\$(tty)\" = \"/dev/tty1\" ]; then
  export XDG_RUNTIME_DIR=\"/run/user/\$(id -u)\"
  exec dbus-run-session -- labwc --session ${app_dir}/scripts/kiosk-launcher.sh
fi
${marker_end}"
  else
    kiosk_block="${marker_start}
if [ \"\$(tty)\" = \"/dev/tty1\" ]; then
  exec labwc --session ${app_dir}/scripts/kiosk-launcher.sh
fi
${marker_end}"
  fi

  # Check if block already exists
  if grep -q "Home Screens Kiosk" "${profile}" 2>/dev/null; then
    # Extract existing block and compare
    local existing
    existing=$(sed -n "/# --- Home Screens Kiosk ---/,/# --- End Kiosk ---/p" "${profile}")
    if [ "${existing}" = "${kiosk_block}" ]; then
      return 1  # already current
    fi
    # Delete old block and append updated one (atomic via temp file + mv)
    local tmp="${profile}.tmp.$$"
    trap 'rm -f "${tmp}" 2>/dev/null' RETURN
    sed "/# --- Home Screens Kiosk ---/,/# --- End Kiosk ---/d" "${profile}" > "${tmp}"
    echo "${kiosk_block}" >> "${tmp}"
    mv "${tmp}" "${profile}"
    trap - RETURN
  else
    # Fresh install: append
    echo "${kiosk_block}" >> "${profile}"
  fi

  # Fix ownership when running as root during image build / setup-system
  if [ "$(id -u)" -eq 0 ] && [ -n "${USER}" ] && [ "${USER}" != "root" ]; then
    chown "${USER}:${USER}" "${profile}"
  fi
  return 0
}

# --- Font aliases ---

setup_font_aliases() {
  # Point the CSS generic families at real fonts.
  #
  # On a stock Raspberry Pi OS with fonts-noto-color-emoji installed,
  # `fc-match sans-serif`, `serif` and `monospace` all return Noto Color Emoji,
  # a font with no Latin glyphs. Chromium then resolves Latin text per glyph
  # through whatever comes next, so letters and digits can land in different
  # faces and text measures wrong.
  #
  # Home Screens' own font stacks always name a bundled face before any
  # generic, so the app does not depend on this. It is here for CSS the app
  # does not control: plugin stylesheets ship with the plugin, and an author
  # writing `font-family: sans-serif` should get a readable face, not emoji.
  #
  # Idempotent. Sets FONT_ALIAS_CHANGES so callers can fold it into their own
  # change tracking, matching setup_boot_splash.
  # Keep household font preferences in local.conf intact. Load our defaults
  # after user/local aliases and before the distribution's generic aliases:
  # fontconfig gives the earlier preferred families priority.
  local conf="/etc/fonts/conf.d/59-home-screens-font-aliases.conf"
  FONT_ALIAS_CHANGES=""

  local body
  body="$(cat <<'FONTCONF'
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<!-- Managed by Home Screens (setup_font_aliases). Edits will be replaced. -->
<fontconfig>
  <alias><family>sans-serif</family><prefer><family>DejaVu Sans</family></prefer></alias>
  <alias><family>serif</family><prefer><family>DejaVu Serif</family></prefer></alias>
  <alias><family>monospace</family><prefer><family>DejaVu Sans Mono</family></prefer></alias>
</fontconfig>
FONTCONF
)"

  if [ "$(cat "${conf}" 2>/dev/null)" != "${body}" ]; then
    sudo mkdir -p /etc/fonts/conf.d
    printf '%s\n' "${body}" | sudo tee "${conf}" >/dev/null
    FONT_ALIAS_CHANGES="fontconfig,"
  fi
  # Earlier RCs owned local.conf. Remove only our exact, unmodified output;
  # even a file carrying our marker may now contain a user's custom settings.
  if [ "$(cat /etc/fonts/local.conf 2>/dev/null)" = "${body}" ]; then
    sudo rm /etc/fonts/local.conf
    FONT_ALIAS_CHANGES="fontconfig,"
  fi
  if [ -n "${FONT_ALIAS_CHANGES}" ]; then
    # Refresh the cache so the next Chromium start picks the aliases up.
    sudo fc-cache -f >/dev/null 2>&1 || true
  fi
  return 0
}

# --- Plymouth boot splash ---

# Make home-screens the default boot theme, by whichever mechanism this distro
# has. Returns 0 when something changed, 1 when nothing needed doing or the
# distro offers no way to do it.
#
# Debian (so Raspberry Pi OS) ships plymouth-set-default-theme in the plymouth
# package at /usr/sbin. Ubuntu ships it nowhere at all (the binary is in no
# noble package at any path) and manages the theme through the
# default.plymouth alternative instead. This used to call the Debian path
# literally, so on Ubuntu the boot splash took down `setup-system` under
# `set -e`: the install died at its last step, and every editor update died
# after the atomic swap and never restarted the server. A boot splash is
# decoration. It must never fail the run, so every branch here is tolerant.
#
# Usage: hs_set_plymouth_theme <theme_dir> <theme_changed>
hs_set_plymouth_theme() {
  local theme_dir="${1}" theme_changed="${2:-false}"
  local setter current_theme candidate

  # /usr/sbin is not on a non-root PATH on Debian, so look there directly
  # before asking the shell: `command -v` alone would miss it on the Pi.
  for candidate in /usr/sbin/plymouth-set-default-theme /usr/bin/plymouth-set-default-theme; do
    [ -x "${candidate}" ] && { setter="${candidate}"; break; }
  done
  [ -z "${setter:-}" ] && setter="$(command -v plymouth-set-default-theme 2>/dev/null || true)"

  if [ -n "${setter:-}" ]; then
    current_theme=$("${setter}" 2>/dev/null || true)
    if [ "${current_theme}" = "home-screens" ] && [ "${theme_changed}" != true ]; then
      return 1
    fi
    if sudo "${setter}" home-screens && sudo update-initramfs -u; then
      return 0
    fi
    warn "Could not set the boot splash theme. Continuing: this only affects the picture shown while the device starts up."
    return 1
  fi

  # No setter (Ubuntu and anything else that dropped it): register the theme
  # as the default.plymouth alternative, which is what the Debian helper does
  # underneath and what Ubuntu's own theme packages do for themselves.
  if command -v update-alternatives >/dev/null 2>&1 && [ -f "${theme_dir}/home-screens.plymouth" ]; then
    local link=/usr/share/plymouth/themes/default.plymouth
    if [ "$(readlink -f "${link}" 2>/dev/null)" = "${theme_dir}/home-screens.plymouth" ] \
       && [ "${theme_changed}" != true ]; then
      return 1
    fi
    if sudo update-alternatives --install "${link}" default.plymouth "${theme_dir}/home-screens.plymouth" 100 \
       && sudo update-alternatives --set default.plymouth "${theme_dir}/home-screens.plymouth" \
       && sudo update-initramfs -u; then
      return 0
    fi
    warn "Could not set the boot splash theme. Continuing: this only affects the picture shown while the device starts up."
    return 1
  fi

  warn "This system has no way to set a boot splash theme, so it keeps its own. Everything else is unaffected."
  return 1
}

setup_boot_splash() {
  # Idempotent setup of the Home Screens Plymouth boot splash. Safe to call
  # from both the full install (via upgrade.sh setup-system) and the
  # display-only branch in install.sh: both use the same theme assets.
  #
  #   1. Install plymouth + plymouth-themes if missing
  #   2. Copy the home-screens theme into /usr/share/plymouth/themes/home-screens,
  #      set it as the default, and rebuild the initramfs
  #   3. Add a 5-second minimum display time so the splash is not a single frame
  #   4. Edit /boot/firmware/cmdline.txt for quiet boot (quiet, splash, etc.)
  #   5. Disable the Pi firmware rainbow splash via /boot/firmware/config.txt
  #
  # Usage: setup_boot_splash <theme_src_dir>
  #   theme_src_dir: directory containing home-screens.plymouth, home-screens.script,
  #                  logo.png, dot.png (typically scripts/boot-splash/ in the repo)
  #
  # Sets BOOT_SPLASH_CHANGES (comma-separated, no trailing comma) so callers
  # like upgrade.sh's setup-system can fold it into their own change tracking.
  local theme_src="${1}"
  local theme_dir="/usr/share/plymouth/themes/home-screens"
  BOOT_SPLASH_CHANGES=""

  # 1. Install plymouth packages if missing
  local missing=""
  local pkg
  for pkg in plymouth plymouth-themes; do
    if ! dpkg -s "${pkg}" &>/dev/null; then
      missing="${missing} ${pkg}"
    fi
  done
  if [ -n "${missing}" ]; then
    sudo apt-get install -y -qq ${missing}
    BOOT_SPLASH_CHANGES="${BOOT_SPLASH_CHANGES}plymouth-packages,"
  fi

  # 2. Copy theme files (only when content actually differs) and set default
  if [ -d "${theme_src}" ]; then
    local theme_changed=false
    local f
    for f in home-screens.plymouth home-screens.script logo.png dot.png; do
      if [ -f "${theme_src}/${f}" ] && { [ ! -f "${theme_dir}/${f}" ] || ! cmp -s "${theme_src}/${f}" "${theme_dir}/${f}"; }; then
        theme_changed=true
      fi
    done

    if [ "${theme_changed}" = true ]; then
      sudo mkdir -p "${theme_dir}"
      sudo cp "${theme_src}/home-screens.plymouth" "${theme_dir}/"
      sudo cp "${theme_src}/home-screens.script" "${theme_dir}/"
      [ -f "${theme_src}/logo.png" ] && sudo cp "${theme_src}/logo.png" "${theme_dir}/"
      [ -f "${theme_src}/dot.png" ] && sudo cp "${theme_src}/dot.png" "${theme_dir}/"
    fi

    if hs_set_plymouth_theme "${theme_dir}" "${theme_changed}"; then
      BOOT_SPLASH_CHANGES="${BOOT_SPLASH_CHANGES}plymouth,"
    fi
  fi

  # 3. Plymouth minimum display time (5 seconds)
  local plymouth_quit_drop="/etc/systemd/system/plymouth-quit.service.d/delay.conf"
  local desired_delay="[Service]
ExecStartPre=/bin/sleep 5"
  if [ ! -f "${plymouth_quit_drop}" ] || [ "$(cat "${plymouth_quit_drop}")" != "${desired_delay}" ]; then
    sudo mkdir -p "$(dirname "${plymouth_quit_drop}")"
    echo "${desired_delay}" | sudo tee "${plymouth_quit_drop}" > /dev/null
    sudo systemctl daemon-reload
    BOOT_SPLASH_CHANGES="${BOOT_SPLASH_CHANGES}plymouth-delay,"
  fi

  # 4. Quiet boot (suppress kernel messages, hide cursor/logo)
  local cmdline="/boot/firmware/cmdline.txt"
  if [ -f "${cmdline}" ]; then
    local cmdline_updated=false
    local current_cmdline
    current_cmdline=$(cat "${cmdline}")

    # Remove serial console: forces Plymouth into framebuffer mode
    if echo "${current_cmdline}" | grep -qE 'console=(serial|ttyAMA|ttyS)[0-9]'; then
      current_cmdline=$(echo "${current_cmdline}" | sed -E 's/ ?console=(serial|ttyAMA|ttyS)[0-9][^ ]*//g')
      cmdline_updated=true
    fi

    # Remove plymouth.debug if present (leftover from troubleshooting)
    if echo "${current_cmdline}" | grep -q 'plymouth\.debug'; then
      current_cmdline=$(echo "${current_cmdline}" | sed -E 's/ ?plymouth\.debug//g')
      cmdline_updated=true
    fi

    local param
    for param in quiet "loglevel=0" "logo.nologo" "vt.global_cursor_default=0" "consoleblank=0" splash; do
      if ! echo " ${current_cmdline} " | grep -q " ${param} "; then
        current_cmdline="${current_cmdline} ${param}"
        cmdline_updated=true
      fi
    done
    if [ "${cmdline_updated}" = true ]; then
      echo "${current_cmdline}" | sudo tee "${cmdline}" > /dev/null
      BOOT_SPLASH_CHANGES="${BOOT_SPLASH_CHANGES}cmdline,"
    fi
  fi

  # 5. Disable firmware rainbow splash
  local config_txt="/boot/firmware/config.txt"
  if [ -f "${config_txt}" ]; then
    if grep -q "^disable_splash=" "${config_txt}"; then
      if ! grep -q "^disable_splash=1" "${config_txt}"; then
        sudo sed -i 's/^disable_splash=.*/disable_splash=1/' "${config_txt}"
        BOOT_SPLASH_CHANGES="${BOOT_SPLASH_CHANGES}config-txt,"
      fi
    elif ! grep -q "^disable_splash=1" "${config_txt}"; then
      echo "disable_splash=1" | sudo tee -a "${config_txt}" > /dev/null
      BOOT_SPLASH_CHANGES="${BOOT_SPLASH_CHANGES}config-txt,"
    fi
  fi

  # Trim trailing comma so callers can append cleanly
  BOOT_SPLASH_CHANGES="${BOOT_SPLASH_CHANGES%,}"
}
