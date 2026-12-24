#!/usr/bin/env bash
# Home Screens password reset.
#
# Installed as /usr/local/bin/home-screens-reset-password. Run it on the
# device (plug in a keyboard, or SSH in) when nobody can remember the editor
# password. It clears the stored password so Home Screens opens without one;
# a new password is set again from Settings > Security.
#
# Deliberately narrow: it touches only the password fields. The IP allowlist
# and the display token are preserved, matching what "Turn off the password"
# does in the editor, so a household running "no password, but LAN-only"
# keeps that setting.
#
# Safe to run with sudo: the new auth.json is handed to the account that owns
# the data folder, which is the account Home Screens runs as. In a container
# that account is known for certain, so the file goes to it, and a data folder
# it cannot write in is said rather than called done.
#
# Configuration (env):
#   HS_DATA_DIR: data directory to operate on. Defaults to the standard
#                 install path, then ./data, so it also works from a checkout.
#   HS_PROC_DIR: where to read running processes from (tests only).
set -euo pipefail

DEFAULT_DATA_DIR="/opt/home-screens/current/data"

# hs_owner_of <path>
# Prints the numeric owner and group of <path> as uid:gid. Through node,
# which this script needs anyway, because stat takes different flags on
# Linux and macOS.
hs_owner_of() {
  node -e 'const s = require("fs").statSync(process.argv[1]); process.stdout.write(`${s.uid}:${s.gid}`)' "$1"
}

# hs_give_to_data_owner <file> <data-dir> [uid:gid]
# Hands <file> to the owner and group of <data-dir>, or to the account named
# when it is known: a folder open to everyone may belong to someone else. Home Screens reads
# auth.json as that account, and a file this script wrote under sudo would
# otherwise belong to root with mode 600: Home Screens could not read it, and
# nobody could sign in at all. Run as the owner it changes nothing. Run as
# anyone else without sudo it fails, and auth.json is left as it was.
hs_give_to_data_owner() {
  local file="$1" data_dir="$2" owner="${3:-}"
  if [ -z "${owner}" ]; then
    owner=$(hs_owner_of "${data_dir}") || return 1
  fi
  chown "${owner}" "${file}" 2>/dev/null
}

# hs_hub_account
# Prints uid:gid of the account Home Screens runs as, in a container, where it
# is the first process and this script sees it. Prints nothing anywhere else,
# nor in a container that shares its processes with the computer or another
# container: the first one there is somebody else's, often root's, and a file
# given to root is one Home Screens cannot read.
hs_hub_account() {
  [ "${HS_INSTALL_TYPE:-}" = "docker" ] || return 0
  # Home Screens is `node server.js`, with or without a small init in front of
  # it that runs as the same account. Next calls its own process next-server.
  tr '\0' ' ' < "${HS_PROC_DIR:-/proc}/1/cmdline" 2>/dev/null \
    | grep -Eq '(^|[ /])server\.js( |$)|^next-server' || return 0
  # The second number of each line is the one permissions are checked against.
  awk '$1 == "Uid:" { u = $3 } $1 == "Gid:" { g = $3 } END { if (u != "" && g != "") printf "%s:%s", u, g }' \
    "${HS_PROC_DIR:-/proc}/1/status" 2>/dev/null || true
}

# hs_can_save <uid:gid> <data-dir>
# Whether that account can save in the folder. Root becomes the account to
# find out; the account itself just tries. Anyone else cannot tell, and is not
# stopped by it.
hs_can_save() {
  node -e '
    const [uid, gid] = process.argv[1].split(":").map(Number);
    const fs = require("fs");
    if (process.getuid() !== uid) {
      if (process.getuid() !== 0) process.exit(0);
      // Its other groups count too: the folder may be open to one of them.
      let status = "";
      try { status = fs.readFileSync((process.env.HS_PROC_DIR || "/proc") + "/1/status", "utf8"); } catch {}
      const others = (/^Groups:(.*)$/m.exec(status) || ["", ""])[1].trim().split(/\s+/).filter(Boolean).map(Number);
      process.setgroups([gid, ...others]);
      process.setgid(gid);
      process.setuid(uid);
    }
    try { fs.accessSync(process.argv[2], fs.constants.W_OK | fs.constants.X_OK); } catch { process.exit(1); }
  ' "$1" "$2"
}

DATA_DIR="${HS_DATA_DIR:-}"
if [ -z "${DATA_DIR}" ]; then
  if [ -d "${DEFAULT_DATA_DIR}" ]; then
    DATA_DIR="${DEFAULT_DATA_DIR}"
  elif [ -d "./data" ]; then
    DATA_DIR="./data"
  else
    echo "Could not find the Home Screens data folder." >&2
    echo "Looked in ${DEFAULT_DATA_DIR} and ./data." >&2
    echo "Set HS_DATA_DIR to the right folder and run this again." >&2
    exit 1
  fi
fi

AUTH_FILE="${DATA_DIR}/auth.json"

if [ ! -f "${AUTH_FILE}" ]; then
  echo "There is no password set on this device: nothing to reset."
  echo "Open Home Screens in a browser and it will let you straight in."
  exit 0
fi

# Clearing the password does not help a hub that cannot use its folder: it
# would still not open the new file, or could not save the next password.
HUB_ACCOUNT=$(hs_hub_account)
if [ -n "${HUB_ACCOUNT}" ] && ! hs_can_save "${HUB_ACCOUNT}" "${DATA_DIR}"; then
  echo "Nothing was changed. Home Screens runs as user ${HUB_ACCOUNT%%:*}, and its data folder belongs to another user, so it can't open or save anything there." >&2
  echo "On the computer running Docker, make the data and backgrounds folders belong to user ${HUB_ACCOUNT%%:*}, or set user: in your compose file to the user they belong to. Then start the container again." >&2
  echo "If Home Screens still asks for a password you don't know after that, run this again." >&2
  exit 1
fi

if [ ! -w "${AUTH_FILE}" ]; then
  echo "No permission to change ${AUTH_FILE}." >&2
  echo "Run this again with sudo, or as the user that installed Home Screens." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found, so this script cannot edit ${AUTH_FILE}." >&2
  echo "Deleting that file by hand also clears the password." >&2
  exit 1
fi

# Rewrite in place through a temp file in the same directory, so an
# interrupted write can never leave a half-written auth.json behind (the
# server treats a corrupt one as fatal rather than as "no password").
RESET_TMP="${DATA_DIR}/.auth.json.reset.$$"
trap 'rm -f "${RESET_TMP}"' EXIT

node - "${AUTH_FILE}" "${RESET_TMP}" <<'NODE'
const fs = require('fs');

const [file, tmp] = process.argv.slice(2);
let state;
try {
  state = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch {
  // A file we cannot parse is already unusable; replacing it wholesale is
  // both the reset and the repair.
  state = {};
}

// Same fields "Turn off the password" clears, and the same ones it keeps.
const next = {
  passwordHash: null,
  salt: null,
  cookieSecret: null,
  displayToken: null,
};
for (const key of ['displayToken', 'ipAllowlist', 'ipBypassAuth', 'ipRestrictAccess', 'phonesSignedOutAt']) {
  if (state[key] !== undefined) next[key] = state[key];
}
// Phones that signed in to the account before this have to do so again.
if (state.passwordHash) next.phonesSignedOutAt = Date.now();

fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
NODE

if ! hs_give_to_data_owner "${RESET_TMP}" "${DATA_DIR}" "${HUB_ACCOUNT}"; then
  echo "Could not give the new ${AUTH_FILE} to the account that owns ${DATA_DIR}, so nothing was changed." >&2
  echo "Run this again with sudo, or as the user that installed Home Screens." >&2
  exit 1
fi
mv -f "${RESET_TMP}" "${AUTH_FILE}"

echo "Done. Home Screens no longer asks for a password."
echo "Open it in a browser, then set a new password in Settings > Security."
