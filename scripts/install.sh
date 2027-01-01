#!/usr/bin/env bash
set -euo pipefail

# Home Screens - Raspberry Pi Install Script
# Downloads a pre-built release from GitHub and configures the kiosk.
#
# Usage - pipe straight from GitHub, no clone needed (see the self-download
# guard below, which fetches the companion files this form is missing):
#   curl -fsSL https://raw.githubusercontent.com/home-screens/home-screens/main/scripts/install.sh | bash
#
# Or from a clone, if you would rather read the script before running it:
#   git clone https://github.com/home-screens/home-screens.git
#   ~/home-screens/scripts/install.sh
#
# Options:
#   --desktop            Raspberry Pi OS with Desktop (default is Lite)
#   --version v1.2.0     Install a specific release tag instead of the latest
#   --port 8080          Serve on a custom port (default is 3000)
#   --non-interactive    Skip the display prompts and take the defaults
#   --display-only       Kiosk only, no Node.js and no server (requires --backend)
#   --backend <url>      Hub URL the kiosk points at
#   --display-id <id>    Pin a display id instead of deriving one from the hostname
#
# Piped runs take the same options after `-s --`:
#   curl -fsSL <url> | bash -s -- --desktop
#
# Display-only spoke pointed at a hub Pi:
#   ~/home-screens/scripts/install.sh --display-only --backend http://192.168.1.100:3000
#   ~/home-screens/scripts/install.sh --display-only --backend http://hub:3000 --display-id kitchen
#
# After the install reboots, adopt the Pi on the hub:
#   Settings > Per display > All displays, then click the Pi in the unadopted
#   list at the bottom. No token to paste.

# --- Self-download guard (enables: curl -fsSL <url> | bash) ─────────────
# When running standalone without companion files (lib/common.sh, boot-splash/),
# download them from GitHub to a temp directory and re-launch from there.
_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd 2>/dev/null || echo "")"
if [ -z "${_SCRIPT_DIR}" ] || [ ! -f "${_SCRIPT_DIR}/lib/common.sh" ]; then
  _TMP="$(mktemp -d)"
  _REPO="home-screens/home-screens"
  _BRANCH="main"
  _BASE="https://raw.githubusercontent.com/${_REPO}/${_BRANCH}/scripts"
  printf '\n  Downloading installer files...\n\n'
  mkdir -p "${_TMP}/lib" "${_TMP}/boot-splash" "${_TMP}/share"
  curl -fsSL "${_BASE}/install.sh" -o "${_TMP}/install.sh"
  curl -fsSL "${_BASE}/lib/common.sh" -o "${_TMP}/lib/common.sh"
  for _f in home-screens.plymouth home-screens.script logo.png dot.png; do
    curl -fsSL "${_BASE}/boot-splash/${_f}" -o "${_TMP}/boot-splash/${_f}"
  done
  # Reporter files: required so display-only installs run via `curl | bash`
  # can install the hardware reporter. Without these the install_reporter()
  # call below falls through to its "Reporter script not found" warning and
  # the Pi silently skips hw-stats posting, contradicting the adoption UI.
  #
  # The kiosk-* files are the spoke shell layer and its self-updater. They
  # used to be heredocs inside this script, which is exactly why Pis in the
  # field froze at flash time: a launcher that only exists as a string
  # literal can never be re-shipped. They are real files now, and the same
  # set is what the hub serves back through /api/display/kiosk-bundle.
  for _f in reporter.sh home-screens-reporter.service home-screens-reporter.timer \
            kiosk-launcher-display.sh kiosk-update.sh kiosk-update-install.sh \
            kiosk-update-privileged.sh rotate-display.sh kiosk-outputs.sh \
            labwc-rc.sh splash-orientation.sh \
            home-screens-kiosk-update.service home-screens-kiosk-update.timer; do
    curl -fsSL "${_BASE}/${_f}" -o "${_TMP}/${_f}"
  done
  curl -fsSL "${_BASE}/share/connecting.html" -o "${_TMP}/share/connecting.html"
  _HS_BOOTSTRAP_TMP="${_TMP}" exec bash "${_TMP}/install.sh" "$@"
fi

INSTALL_BASE="/opt/home-screens"
APP_DIR="${INSTALL_BASE}/current"
# Where the user's own files wait while a re-install replaces the app tree.
# A sibling of current/ (like .staging and .rollback) so moving a photo
# library that can run to gigabytes is a rename on the same disk rather than
# a copy into /tmp.
PRESERVE_DIR="${APP_DIR}.preserve"
# Where a downloaded release is unpacked and checked before it replaces the
# app tree. Also a sibling of current/, so putting it in place is a rename.
INCOMING_DIR="${APP_DIR}.incoming"

# Put back whatever the install step moved aside. Safe to call when nothing
# was staged, and safe to call twice.
restore_user_files() {
  [ -d "${PRESERVE_DIR}" ] || return 0
  mkdir -p "${APP_DIR}"
  if [ -d "${PRESERVE_DIR}/data" ]; then
    rm -rf "${APP_DIR}/data"
    mv "${PRESERVE_DIR}/data" "${APP_DIR}/data"
  fi
  if [ -d "${PRESERVE_DIR}/backgrounds" ]; then
    mkdir -p "${APP_DIR}/public"
    rm -rf "${APP_DIR}/public/backgrounds"
    mv "${PRESERVE_DIR}/backgrounds" "${APP_DIR}/public/backgrounds"
  fi
  local f
  shopt -s nullglob
  for f in "${PRESERVE_DIR}"/.env*; do
    mv "${f}" "${APP_DIR}/"
  done
  shopt -u nullglob
  rmdir "${PRESERVE_DIR}" 2>/dev/null || true
}

# Runs however the script exits, so a failure between tearing down the old
# tree and extracting the new one still hands the user their files back.
_hs_cleanup() {
  restore_user_files
  rm -rf "${INCOMING_DIR}" 2>/dev/null || true
  if [ -n "${_HS_BOOTSTRAP_TMP:-}" ]; then
    rm -rf "${_HS_BOOTSTRAP_TMP}"
  fi
  return 0
}
trap _hs_cleanup EXIT

REPO="home-screens/home-screens"
NODE_MAJOR=22

# --- Shared functions ---
source "$(dirname "$0")/lib/common.sh"

# --- Parse flags ---
PI_VARIANT="lite"
REQUESTED_VERSION=""
REQUESTED_PORT=""
DISPLAY_ONLY="false"
BACKEND_URL=""
DISPLAY_NODE_ID=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --desktop) PI_VARIANT="desktop"; shift ;;
    --version)
      if [ -z "${2:-}" ]; then error "--version requires a tag (e.g. --version v1.2.0)"; fi
      REQUESTED_VERSION="$2"; shift 2 ;;
    --port)
      if [ -z "${2:-}" ]; then error "--port requires a number (e.g. --port 8080)"; fi
      if ! [[ "${2}" =~ ^[0-9]+$ ]]; then error "--port must be a number (e.g. --port 8080)"; fi
      REQUESTED_PORT="$2"; shift 2 ;;
    --non-interactive) NON_INTERACTIVE="true"; shift ;;
    --display-only) DISPLAY_ONLY="true"; shift ;;
    --backend)
      if [ -z "${2:-}" ]; then error "--backend requires a URL (e.g. --backend http://hub:3000)"; fi
      BACKEND_URL="$2"; shift 2 ;;
    --display-id)
      if [ -z "${2:-}" ]; then error "--display-id requires a value (e.g. --display-id kitchen)"; fi
      DISPLAY_NODE_ID="$2"; shift 2 ;;
    *)      error "Unknown option: $1" ;;
  esac
done

# --- Install log ---
# Started only once the options are understood: it empties the last
# install's log, which a mistyped retry after a failed install must keep.
setup_logging

# --- Reporter helper (display-only Pis only) ---
# Installs /usr/local/bin/home-screens-reporter.sh + systemd unit files +
# /etc/default/home-screens-reporter. The reporter POSTs to
# /api/display/hw-stats on the hub, which is gated only by
# requireAdoptedDisplay, no bearer token needed. Arguments:
#   $1 = display ID (e.g. "kitchen")
#   $2 = hub base URL (e.g. "http://192.168.1.100:3000")
install_reporter() {
  local display_id="$1"
  local hub_url="$2"
  local script_src="${APP_DIR}/scripts/reporter.sh"

  # --display-only Pis don't have APP_DIR/scripts/reporter.sh yet: fall back
  # to the repo clone (or bootstrap temp dir) where the installer actually ran.
  if [ ! -f "${script_src}" ]; then
    script_src="$(cd "$(dirname "$0")" && pwd)/reporter.sh"
  fi

  if [ ! -f "${script_src}" ]; then
    warn "Reporter script not found at ${script_src}: skipping reporter install."
    return 1
  fi

  sudo install -m 0755 "${script_src}" /usr/local/bin/home-screens-reporter.sh

  sudo install -m 0644 "$(dirname "${script_src}")/home-screens-reporter.service" \
    /etc/systemd/system/home-screens-reporter.service
  sudo install -m 0644 "$(dirname "${script_src}")/home-screens-reporter.timer" \
    /etc/systemd/system/home-screens-reporter.timer

  sudo tee /etc/default/home-screens-reporter >/dev/null <<EOF
HOME_SCREENS_DISPLAY_ID=${display_id}
HOME_SCREENS_HUB_URL=${hub_url}
EOF
  sudo chmod 0644 /etc/default/home-screens-reporter

  sudo systemctl daemon-reload
  sudo systemctl enable --now home-screens-reporter.timer
}

# --- Display prompts (hub and display-only installs) ---
# Asks which way up the screen hangs and at what resolution, and sets
# WLR_TRANSFORM ("90", "270", "180", or empty for no rotation) and
# DISPLAY_MODE (a resolution such as 1920x1080, or empty to leave the screen
# at its own choice), and DISPLAY_ORIENTATION ("portrait" or "landscape", the
# way the wall hangs). The rotation assumes a wide monitor; on a screen that
# is tall by nature kiosk-outputs.sh works the real one out from the
# orientation. With --non-interactive nothing is asked: portrait, and the
# resolution the screen prefers when the kernel reports one.
# HS_DRM_DIR is a test seam, never set on a device.
prompt_display_config() {
  local orient_choice display_res native_res
  # The screen's preferred resolution: the first mode the kernel lists.
  native_res=$(cat "${HS_DRM_DIR:-/sys/class/drm}"/card*-*/modes 2>/dev/null | head -1 || true)
  DISPLAY_MODE=""

  if [ "${NON_INTERACTIVE}" = "true" ]; then
    WLR_TRANSFORM="90"
    DISPLAY_ORIENTATION="portrait"
    if [ -n "${native_res}" ]; then
      DISPLAY_MODE="${native_res}"
      info "Auto-detected display resolution: ${DISPLAY_MODE}"
    else
      info "Using default display config (portrait 90°, 1080×1920)."
    fi
    return 0
  fi

  echo ""
  echo "  How is your display oriented?"
  echo "  1) Portrait (default, rotated 90° clockwise)"
  echo "  2) Portrait (rotated 90° counter-clockwise)"
  echo "  3) Landscape (no rotation)"
  echo "  4) Inverted (rotated 180°)"
  echo ""
  read -rp "  Display orientation [1]: " orient_choice
  case "${orient_choice:-1}" in
    2) WLR_TRANSFORM="270"; DISPLAY_ORIENTATION="portrait"  ;;
    3) WLR_TRANSFORM="";    DISPLAY_ORIENTATION="landscape" ;;
    4) WLR_TRANSFORM="180"; DISPLAY_ORIENTATION="landscape" ;;
    *) WLR_TRANSFORM="90";  DISPLAY_ORIENTATION="portrait"  ;;
  esac

  echo ""
  echo "  Enter display resolution (e.g. 1920x1080, 2560x1440)"
  echo "  Leave blank to use the display's preferred resolution."
  echo ""
  read -rp "  Resolution [auto]: " display_res
  if [ -n "${display_res}" ]; then
    DISPLAY_MODE="${display_res}"
    info "Display resolution set to ${DISPLAY_MODE}."
  elif [ -n "${native_res}" ]; then
    DISPLAY_MODE="${native_res}"
    info "Auto-detected display resolution: ${DISPLAY_MODE}"
  fi
  return 0
}

# --- Release download (hub install) ---
# What hs_download_release has to say while it works, in the installer's voice.
hs_download_release_note() {
  case "$1" in
    checksum-start) info "Verifying checksum..." ;;
    checksum-ok)    info "Checksum OK." ;;
  esac
}

# download_release <download_dir>
# Downloads ${LATEST_TAG} into <download_dir>, checks it, and leaves its path
# in RELEASE_TARBALL. Stops the install with the reason when it cannot.
download_release() {
  local download_dir="$1" reason_file reason
  info "Downloading ${LATEST_TAG}..."
  reason_file="$(mktemp)"
  # File descriptor 3 is where the helper shows its progress.
  if ! { RELEASE_TARBALL="$(hs_download_release "${REPO}" "${LATEST_TAG}" "${download_dir}" 2>"${reason_file}")"; } 3>&1; then
    reason="$(cat "${reason_file}")"
    rm -f "${reason_file}"
    error "${reason:-Failed to download ${LATEST_TAG}.}"
  fi
  rm -f "${reason_file}"
}

# unpack_release
# Unpacks RELEASE_TARBALL into INCOMING_DIR and checks it is a whole release,
# so a bad download stops the install while the old app is still in place.
unpack_release() {
  local reason
  rm -rf "${INCOMING_DIR}"
  mkdir -p "${INCOMING_DIR}"
  info "Extracting..."
  tar -xzf "${RELEASE_TARBALL}" -C "${INCOMING_DIR}"
  rm -f "${RELEASE_TARBALL}"
  if ! reason="$(hs_validate_release_tree "${INCOMING_DIR}" 2>&1)"; then
    rm -rf "${INCOMING_DIR}"
    error "${reason}"
  fi
}

# --- Preflight ---
ensure_tty
check_arch
check_not_root

# --- Display-only branch: skip Node, tarball, server setup. Just kiosk. ---
if [ "${DISPLAY_ONLY}" = "true" ]; then
  if [ -z "${BACKEND_URL}" ]; then
    error "--display-only requires --backend <url> (e.g. --backend http://192.168.1.100:3000)"
  fi
  # Strip trailing slash so URL composition stays clean
  BACKEND_URL="${BACKEND_URL%/}"

  # Auto-generate a display ID from the hostname when none was given.
  # Lowercase, swap any non-alnum to '-', strip leading/trailing dashes,
  # truncate to leave room for a 5-char "-XXXX" suffix, and append four
  # random lowercase-alphanumeric characters from /dev/urandom. The
  # suffix prevents two Pis with the same hostname (the Raspberry Pi OS
  # default of "raspberrypi" is a classic case) from colliding on the
  # same display id when they're both adopted via --display-only.
  if [ -z "${DISPLAY_NODE_ID}" ]; then
    HOST_SLUG=$(hostname \
      | tr '[:upper:]' '[:lower:]' \
      | sed 's/[^a-z0-9]/-/g; s/^-*//; s/-*$//' \
      | cut -c1-59 \
      | sed 's/-*$//')
    if [ -z "${HOST_SLUG}" ]; then
      HOST_SLUG="display"
    fi
    # LC_ALL=C makes tr treat /dev/urandom as bytes regardless of locale.
    # The 2>/dev/null swallows the harmless "broken pipe" warning, and the
    # outer ( ... ) || true keeps `set -euo pipefail` from killing the
    # script when tr exits 141 after head -c 4 closes the pipe, without
    # this guard the whole install silently exits right after the banner.
    RAND_SUFFIX=$( (LC_ALL=C tr -dc 'a-z0-9' < /dev/urandom 2>/dev/null | head -c 4) || true)
    if [ "${#RAND_SUFFIX}" -ne 4 ]; then
      # Fallback: very unusual /dev/urandom failure. $RANDOM is enough
      # entropy for a 4-char suffix when we just need a tiebreaker.
      RAND_SUFFIX=$(printf '%04x' $((RANDOM % 65536)))
    fi
    DISPLAY_NODE_ID="${HOST_SLUG}-${RAND_SUFFIX}"
    info "Auto-generated display ID: ${DISPLAY_NODE_ID} (override with --display-id)"
  fi

  # Validate the ID is URL-safe and within the 64-char cap enforced by
  # display-filter.ts + display-commands.ts. Without this cap, a hostname
  # like an overly long auto-generated string would pass the regex here and
  # then get silently rejected by the API layer: the display would never
  # show up in the editor's unadopted list with no visible error.
  if ! [[ "${DISPLAY_NODE_ID}" =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
    error "Invalid --display-id '${DISPLAY_NODE_ID}': must be lowercase letters, digits, hyphens (e.g. kitchen, bedroom-tv)"
  fi
  if [ "${#DISPLAY_NODE_ID}" -gt 64 ]; then
    error "Invalid --display-id '${DISPLAY_NODE_ID}': max length is 64 characters (got ${#DISPLAY_NODE_ID})"
  fi

  info "Display-only install: backend ${BACKEND_URL}, display ${DISPLAY_NODE_ID}"

  # 1. Install only the kiosk-side packages. No Node, no Next.js.
  # jq is required by /usr/local/bin/home-screens-reporter.sh for JSON
  # assembly: display-only Pis don't have it from the Node.js/Next.js path
  # that the hub install pulls in transitively.
  info "Installing kiosk packages..."
  sudo apt-get update -qq
  # python3 is what the kiosk launcher uses to turn off Chromium's translate prompt.
  # wlopm is what the panel power agent drives the screen with; see
  # scripts/kiosk-power-agent.sh. kanshi keeps the screen's rotation and
  # resolution when a monitor reconnects; see scripts/kiosk-outputs.sh.
  sudo apt-get install -y -qq chromium labwc wtype wlr-randr wlopm kanshi fonts-noto-color-emoji fonts-dejavu-core curl jq python3
  if [ "${PI_VARIANT}" = "lite" ]; then
    sudo apt-get install -y -qq fonts-noto-core libpam-systemd dbus-user-session
  fi

  # 2. GPU group access for labwc/Chromium on Lite
  if [ "${PI_VARIANT}" = "lite" ]; then
    for grp in video render; do
      if getent group "${grp}" >/dev/null 2>&1 && ! id -nG "${USER}" | grep -qw "${grp}"; then
        sudo usermod -aG "${grp}" "${USER}"
      fi
    done
  fi

  # 2b. Plymouth boot splash (Home Screens branded splash on early boot).
  #     The full install gets this via upgrade.sh setup-system, but the
  #     display-only branch never runs that path: call the shared helper
  #     directly so display-only Pis show the same branded boot splash
  #     instead of the vanilla rainbow → black-screen → kiosk transition.
  #     Theme assets ship in scripts/boot-splash/ in the cloned repo.
  SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
  info "Installing boot splash..."
  setup_boot_splash "${SCRIPT_DIR}/boot-splash"

  # 2c. Generic font-family aliases. Same reasoning as the boot splash: the
  #     full install gets this from upgrade.sh setup-system, display-only has
  #     to call the shared helper itself.
  setup_font_aliases

  # 3. Display orientation prompts (same as full install)
  prompt_display_config

  # 4. Create app dir owned by the user. We do not download a tarball: the
  #    only files we need are the kiosk-launcher and a stub HTML page.
  if [ ! -d "${INSTALL_BASE}" ]; then
    sudo mkdir -p "${INSTALL_BASE}"
    sudo chown "${USER}:${USER}" "${INSTALL_BASE}"
  fi
  mkdir -p "${APP_DIR}/data" "${APP_DIR}/scripts" "${APP_DIR}/share"

  # 5. kiosk.conf: same shape as the full install, plus DISPLAY_URL.
  #    The launcher reads this to know which URL to open.
  KIOSK_CONF="${APP_DIR}/data/kiosk.conf"
  : > "${KIOSK_CONF}"
  echo "DISPLAY_URL=\"${BACKEND_URL}/display/${DISPLAY_NODE_ID}\"" >> "${KIOSK_CONF}"
  echo "BACKEND_URL=\"${BACKEND_URL}\"" >> "${KIOSK_CONF}"
  echo "DISPLAY_ID=\"${DISPLAY_NODE_ID}\"" >> "${KIOSK_CONF}"
  [ -n "${DISPLAY_MODE}" ] && echo "DISPLAY_MODE=\"${DISPLAY_MODE}\"" >> "${KIOSK_CONF}"
  [ -n "${WLR_TRANSFORM}" ] && echo "DISPLAY_TRANSFORM=\"${WLR_TRANSFORM}\"" >> "${KIOSK_CONF}"
  echo "DISPLAY_ORIENTATION=\"${DISPLAY_ORIENTATION}\"" >> "${KIOSK_CONF}"
  echo "PI_VARIANT=\"${PI_VARIANT}\"" >> "${KIOSK_CONF}"

  # 6+7. Spoke shell layer + self-updater.
  #
  # The launcher and the "Connecting…" splash used to be heredocs right here,
  # which is precisely why every Pi in the field froze at flash time: a file
  # that only exists as a string literal inside an installer can never be
  # diffed, tested, or re-shipped. They are real repo files now, and this same
  # set is what the hub serves back to spokes through
  # /api/display/kiosk-bundle, so from here on a spoke follows the hub with
  # no SSH and no user action.
  #
  # No --version is passed: the version stamp stays empty so the very first
  # update check adopts the hub's exact bundle, whatever version the hub is
  # on. That matters because this installer's files come from a release tag
  # that need not match the hub's.
  info "Installing kiosk launcher and automatic updates..."
  bash "${SCRIPT_DIR}/kiosk-update-install.sh" --app-dir "${APP_DIR}" --user "${USER}"


  # 7b. The startup picture, turned the way the screen is. After kiosk.conf
  #     and the screen questions, which is why it is not part of step 2b.
  bash "${SCRIPT_DIR}/splash-orientation.sh" "${WLR_TRANSFORM:-normal}" > /dev/null || true

  # 8. labwc rc.xml: the same file the full install gets, from the same
  #    writer, so touch is turned with the picture on a rotated touchscreen.
  LABWC_DIR="${HOME}/.config/labwc"
  mkdir -p "${LABWC_DIR}"
  bash "${APP_DIR}/scripts/labwc-rc.sh" --create > /dev/null

  # 8b. Remove stale Chromium launch from labwc autostart (if present).
  if [ -f "${LABWC_DIR}/autostart" ] && grep -q 'chromium' "${LABWC_DIR}/autostart"; then
    sed -i '/chromium/d' "${LABWC_DIR}/autostart"
  fi

  # 9. Boot to console + autologin on TTY1
  CURRENT_DEFAULT=$(systemctl get-default 2>/dev/null || echo "unknown")
  if [ "${CURRENT_DEFAULT}" != "multi-user.target" ]; then
    sudo systemctl set-default multi-user.target
  fi
  for dm in lightdm gdm3 sddm; do
    if systemctl is-enabled "${dm}" &>/dev/null; then
      sudo systemctl disable "${dm}"
    fi
  done
  AUTOLOGIN_DIR="/etc/systemd/system/getty@tty1.service.d"
  AUTOLOGIN_CONF="${AUTOLOGIN_DIR}/autologin.conf"
  sudo mkdir -p "${AUTOLOGIN_DIR}"
  sudo tee "${AUTOLOGIN_CONF}" >/dev/null <<EOF
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin ${USER} --noclear %I \$TERM
EOF
  sudo systemctl daemon-reload

  # 10. Bash profile kiosk auto-launch (reuses the shared helper)
  write_kiosk_block "${PI_VARIANT}" "${APP_DIR}" || true

  echo ""
  echo -e "${GREEN}============================================${NC}"
  echo -e "${GREEN}  Display-only install complete!${NC}"
  echo -e "${GREEN}============================================${NC}"
  echo ""
  echo "  Hub:          ${BACKEND_URL}"
  echo "  Display ID:   ${DISPLAY_NODE_ID}"
  echo "  Display URL:  ${BACKEND_URL}/display/${DISPLAY_NODE_ID}"
  echo ""
  echo "  Next steps:"
  echo "    1. Reboot this Pi:    sudo reboot"
  echo "    2. On the hub Pi, open the editor → Settings → Displays."
  echo "    3. Adopt '${DISPLAY_NODE_ID}' from the unadopted list and assign it screens."
  echo ""
  if [ -n "${LOGFILE:-}" ]; then
    echo "  Log:          ${LOGFILE}"
    echo ""
  fi

  # Install the hardware reporter. Hub-side auth: none. The hwStats
  # endpoint (/api/display/hw-stats) is gated only by adoption, so the Pi
  # doesn't need to carry a token. Posts 403 until the admin adopts this
  # display on the hub; 200 immediately afterwards.
  if install_reporter "${DISPLAY_NODE_ID}" "${BACKEND_URL}"; then
    info "Hardware reporter installed (timer: home-screens-reporter.timer)."
    info "  Stats will start flowing once '${DISPLAY_NODE_ID}' is adopted on the hub."
  fi

  exit 0
fi

# --- Step 1: Bootstrap packages ---
info "Updating system packages..."
sudo apt-get update -qq
# --with-new-pkgs lets a new kernel in, which arrives as a new package. Not
# full-upgrade: this may be somebody's own Pi, and that can remove packages.
sudo apt-get upgrade --with-new-pkgs -y -qq
info "Installing bootstrap packages..."
sudo apt-get install -y -qq curl vim

# Stop cloud-init (active by default on Raspberry Pi OS) from re-applying
# its cached hostname on every boot. Without this, hostname changes made
# in the editor get silently reverted after the next reboot.
if [ -d /etc/cloud ]; then
  info "Disabling cloud-init hostname management..."
  sudo mkdir -p /etc/cloud/cloud.cfg.d
  echo "preserve_hostname: true" \
    | sudo tee /etc/cloud/cloud.cfg.d/99-home-screens-hostname.cfg >/dev/null

  # Same story for network config: cloud-init's network module rewrites
  # /etc/netplan on every boot from the NoCloud datasource, which contains
  # no wifis: stanza, so any Wi-Fi profile added through the editor (which
  # NetworkManager stores as /etc/netplan/90-NM-<uuid>.yaml on this stack)
  # gets silently deleted at the next reboot.
  info "Disabling cloud-init network management..."
  echo "network: {config: disabled}" \
    | sudo tee /etc/cloud/cloud.cfg.d/99-home-screens-network.cfg >/dev/null
fi

# --- Step 2: Node.js ---
install_node "${NODE_MAJOR}"

# --- Step 3: Download release ---
if [ -n "${REQUESTED_VERSION}" ]; then
  LATEST_TAG="${REQUESTED_VERSION}"
  info "Using requested version ${LATEST_TAG}..."
else
  info "Fetching latest release..."
  LATEST_TAG=$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" | node -e "
    let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
      try { console.log(JSON.parse(d).tag_name); }
      catch { process.exit(1); }
    });
  ")

  if [ -z "${LATEST_TAG}" ]; then
    error "Could not determine latest release tag."
  fi
fi

# Into /tmp, where the installer has always put it. HS_GITHUB_DOWNLOAD_BASE
# points this at a test rig instead of GitHub.
download_release /tmp

# Create the install base owned by the current user.
# The app lives in current/, with staging/rollback siblings for atomic upgrades.
if [ ! -d "${INSTALL_BASE}" ]; then
  sudo mkdir -p "${INSTALL_BASE}"
  sudo chown "${USER}:${USER}" "${INSTALL_BASE}"
fi

# Unpack and check the new release beside the app before anything of the old
# one is touched.
unpack_release

# Move the user's own files aside so they survive the rm -rf below. The
# release tarball carries only the app, so anything they made (their
# settings, their uploaded photos, their .env) has to be carried across by
# hand. Same set upgrade.sh preserves across a release swap.
restore_user_files  # fold in a leftover from a run that was killed outright
mkdir -p "${PRESERVE_DIR}"
if [ -d "${APP_DIR}/data" ]; then
  mv "${APP_DIR}/data" "${PRESERVE_DIR}/data"
fi
if [ -d "${APP_DIR}/public/backgrounds" ]; then
  mv "${APP_DIR}/public/backgrounds" "${PRESERVE_DIR}/backgrounds"
fi
shopt -s nullglob
for _env in "${APP_DIR}"/.env*; do
  mv "${_env}" "${PRESERVE_DIR}/"
done
shopt -u nullglob

rm -rf "${APP_DIR}"
mv "${INCOMING_DIR}" "${APP_DIR}"

restore_user_files

info "Installed ${LATEST_TAG} to ${APP_DIR}"

cd "${APP_DIR}"

# --- Step 4: Create data directory ---
mkdir -p data

# Password-reset helper. Installed as a plain command so the person who set
# the Pi up can clear a forgotten editor password without being told to hand-
# edit a JSON file. /login points at this name.
if [ -f "${APP_DIR}/scripts/reset-password.sh" ]; then
  sudo install -m 0755 "${APP_DIR}/scripts/reset-password.sh" \
    /usr/local/bin/home-screens-reset-password
fi

# --- Step 4b: Port configuration ---
if [ -n "${REQUESTED_PORT}" ]; then
  echo "${REQUESTED_PORT}" > data/port.conf
  PORT="${REQUESTED_PORT}"
  info "Server port set to ${PORT}."
fi

# --- Step 5: Display configuration ---
prompt_display_config

# Save display config to kiosk.conf (consumed by labwc kiosk-launcher.sh)
# Values are quoted to match the format upgrade.sh generates from config.json.
KIOSK_CONF="${APP_DIR}/data/kiosk.conf"
: > "${KIOSK_CONF}"
[ -n "${DISPLAY_MODE}" ] && echo "DISPLAY_MODE=\"${DISPLAY_MODE}\"" >> "${KIOSK_CONF}"
[ -n "${WLR_TRANSFORM}" ] && echo "DISPLAY_TRANSFORM=\"${WLR_TRANSFORM}\"" >> "${KIOSK_CONF}"
echo "DISPLAY_ORIENTATION=\"${DISPLAY_ORIENTATION}\"" >> "${KIOSK_CONF}"
echo "PI_VARIANT=\"${PI_VARIANT}\"" >> "${KIOSK_CONF}"
if [ -n "${WLR_TRANSFORM}" ]; then
  info "Display will be rotated ${WLR_TRANSFORM}° on boot."
fi

# Persist display settings into config.json so upgrades stay in sync.
# upgrade.sh regenerates kiosk.conf from config.json, so without this
# the user's install-time choices would be lost on the first upgrade.
CONFIG_FILE="${APP_DIR}/data/config.json"
node -e "
const [, configFile, transform, mode, variant] = process.argv;
const fs = require('fs');
let c;
try { c = JSON.parse(fs.readFileSync(configFile, 'utf-8')); } catch {
  // Only a config made here, from nothing, is marked for first setup. One
  // that was read above never gains the mark, so running this again over an
  // install that is in use can never bring the setup pages back.
  c = {
    version: 1,
    setupPending: true,
    settings: {
      rotationIntervalMs: 30000,
      displayWidth: 1080, displayHeight: 1920, displayTransform: '90',
      latitude: 0, longitude: 0,
      weather: { provider: 'open-meteo', units: 'imperial' },
      calendar: { googleCalendarIds: [], daysAhead: 7 },
      autoBackup: { enabled: true },
      backupReminder: { enabled: true, intervalDays: 7 }
    },
    screens: [{ id: 'default', name: 'Screen 1', backgroundImage: '', modules: [] }]
  };
}
const s = c.settings = c.settings || {};
s.displayTransform = transform || 'normal';
if (mode) {
  const [a, b] = mode.split('x').map(Number);
  if (a && b) {
    // The layout takes the shape of the orientation that was chosen, whichever
    // way round the screen lists its size: one that is tall by nature reports
    // 1200x1920, and a landscape wall on it is still 1920 wide.
    if (transform === '90' || transform === '270') {
      s.displayWidth = Math.min(a, b);
      s.displayHeight = Math.max(a, b);
    } else {
      s.displayWidth = Math.max(a, b);
      s.displayHeight = Math.min(a, b);
    }
  }
} else {
  // No custom resolution: set default dimensions based on orientation
  if (transform === '90' || transform === '270') {
    s.displayWidth = 1080;
    s.displayHeight = 1920;
  } else {
    s.displayWidth = 1920;
    s.displayHeight = 1080;
  }
}
s.piVariant = variant;
fs.writeFileSync(configFile, JSON.stringify(c, null, 2) + '\n');
" "${CONFIG_FILE}" "${WLR_TRANSFORM}" "${DISPLAY_MODE}" "${PI_VARIANT}"
info "Display settings saved to config.json."

# --- Step 6: System setup (services, kiosk, boot target, autologin) ---
info "Configuring system..."
bash "${APP_DIR}/scripts/upgrade.sh" setup-system

# --- Done ---
echo ""
echo -e "${GREEN}============================================${NC}"
if [ "${PI_VARIANT}" = "desktop" ]; then
  echo -e "${GREEN}  Installation complete! (Pi OS Desktop)${NC}"
else
  echo -e "${GREEN}  Installation complete!${NC}"
fi
echo -e "${GREEN}============================================${NC}"
echo ""
# One address for both: a new install opens on its setup pages, and one that
# is already set up opens on the editor.
echo "  Open this on a phone or computer on your home network:"
echo "    http://$(hostname -I | awk '{print $1}'):${PORT}"
echo ""
echo "  Service:      home-screens (Next.js server)"
echo "  Kiosk:        labwc (launches automatically on TTY1)"
echo "  App:          ${APP_DIR}"
echo "  Data:         ${APP_DIR}/data/config.json"
echo ""
if [ -n "${LOGFILE:-}" ]; then
  echo "  Log:          ${LOGFILE}"
  echo ""
fi
echo "  Commands:"
echo "    sudo systemctl start home-screens    # start server"
echo "    sudo systemctl status home-screens   # check status"
echo "    journalctl -u home-screens -f        # view logs"
echo ""
echo "  Reboot to start the kiosk display:"
echo "    sudo reboot"
echo ""
