#!/bin/bash
# WiFi watchdog for Home Screens display. A timer runs it every two minutes.
# It looks after the WiFi the Pi depends on, and leaves alone a Pi on a cable,
# WiFi somebody turned off or disconnected, and a network change under way.
#
# A Pi between two access points of one network can keep leaving one that works
# to try the other, and lose the WiFi for 10 to 20 seconds each time. One that
# did so three times in an hour is held to the access point it is on. It never
# finds another by itself while held, so the hold is let go at the first sign
# of trouble, before anything else is tried.
LOG_TAG=wifi-watchdog
STATE_DIR="${WIFI_WATCHDOG_STATE_DIR:-/run}"
# Written by the editor during a network change (lib/network-commands.ts):
# the time, in milliseconds, until which to stand down.
PAUSE_FILE="${WIFI_WATCHDOG_PAUSE_FILE:-/tmp/home-screens-network-change}"
CYCLED="${STATE_DIR}/wifi-watchdog-cycled"
RELOADED="${STATE_DIR}/wifi-watchdog-reloaded"
RELOAD_EVERY=600
# When this script last touched the WiFi, and when it last let go of a hold.
ACTED="${STATE_DIR}/wifi-watchdog-acted"
LET_GO="${STATE_DIR}/wifi-watchdog-let-go"
WEAK="${STATE_DIR}/wifi-watchdog-weak"
# What is held: connection, access point, and the start of the Pi it was held
# in. The hold itself is only in memory, but any saved change to the connection
# writes it to the card. This note is on the card too, so it is found again.
HOLD_FILE="${WIFI_WATCHDOG_HOLD_FILE:-/var/lib/home-screens-wifi-hold}"
BOOT_ID=$(cat "${WIFI_WATCHDOG_BOOT_ID_FILE:-/proc/sys/kernel/random/boot_id}" 2>/dev/null)
DROPS_TO_HOLD=3

say() { logger -t "$LOG_TAG" "$1"; }

# An expiry more than ten minutes off is not one the editor wrote.
paused() {
  local until now
  until=$(head -c 20 "$PAUSE_FILE" 2>/dev/null)
  [[ "$until" =~ ^[0-9]{13}$ ]] || return 1
  now=$(date +%s)
  until=$((until / 1000))
  [ "$until" -gt "$now" ] && [ "$until" -le $((now + 600)) ]
}

# Sets GATEWAY and ROUTE_DEV from the default route in use; both empty without one.
read_route() {
  local line
  line=$(ip route show default 2>/dev/null | head -n 1)
  GATEWAY=$(awk '{for (i = 1; i < NF; i++) if ($i == "via") print $(i + 1)}' <<< "$line")
  ROUTE_DEV=$(awk '{for (i = 1; i < NF; i++) if ($i == "dev") print $(i + 1)}' <<< "$line")
}

is_wifi() { nmcli -t -f DEVICE,TYPE device 2>/dev/null | grep -qx "$1:wifi"; }

# Read again every time: after an outage the route comes back with the WiFi.
online() {
  read_route
  [ -n "$GATEWAY" ] && ping -c 3 -W 5 "$GATEWAY" > /dev/null 2>&1
}

# On no access point at all. Not known counts as no: then it asks once more.
unlinked() { iw dev "$IFACE" link 2>/dev/null | grep -q '^Not connected'; }

recovered() { rm -f "$CYCLED"; date +%s > "$ACTED"; say "$1"; exit 0; }

connect() { nmcli connection up uuid "$1" > /dev/null 2>&1; }

in_use() {
  nmcli -t -f UUID,TYPE,DEVICE connection show --active 2>/dev/null \
    | awk -F: -v dev="$IFACE" '$2 == "802-11-wireless" && $3 == dev {print $1; exit}'
}

# The access point a connection is held to, or nothing.
bssid_of() { nmcli -g 802-11-wireless.bssid connection show "$1" 2>/dev/null | sed 's/\\//g'; }

# Seconds since the time in a file; a very long time without one.
since() {
  local moment
  moment=$(cat "$1" 2>/dev/null)
  [[ "$moment" =~ ^[0-9]+$ ]] || moment=0
  echo $(($(date +%s) - moment))
}

# Saved, not only in memory: that also takes off the card what a saved change
# put there. Only if the hold is still ours.
clear_hold() {
  if [ "$(bssid_of "$HELD_CONN")" = "$HELD_BSSID" ]; then
    nmcli connection modify "$HELD_CONN" 802-11-wireless.bssid "" > /dev/null 2>&1 \
      || nmcli connection modify --temporary "$HELD_CONN" 802-11-wireless.bssid "" > /dev/null 2>&1 \
      || return 1
  fi
  rm -f "$HOLD_FILE" "$WEAK"
  HELD_CONN=""
}

# Sets HELD_CONN and HELD_BSSID while a hold of ours is on.
read_hold() {
  local boot
  HELD_CONN=""
  read -r HELD_CONN HELD_BSSID boot 2>/dev/null < "$HOLD_FILE"
  [ -z "$HELD_CONN" ] && return
  # A restart always starts free. Somebody else's choice of one is left alone.
  if [ "$boot" != "$BOOT_ID" ]; then
    say "Free to use any access point again after a restart"
    clear_hold
  elif [ "$(bssid_of "$HELD_CONN")" != "$HELD_BSSID" ]; then
    clear_hold
  fi
}

let_go() {
  say "Letting go of access point $HELD_BSSID: $1"
  clear_hold
  date +%s > "$LET_GO"
}

# While the WiFi works: hold on when it was dropped too often, or let go of an
# access point that has become weak.
settle() {
  local conn link at signal name near from drops weak
  conn=$(in_use)
  [ -z "$conn" ] && return
  link=$(iw dev "$IFACE" link 2>/dev/null)
  at=$(awk '/^Connected to/ {print toupper($3)}' <<< "$link")
  signal=$(awk '/signal:/ {print int($2)}' <<< "$link")
  [ -z "$at" ] || [ -z "$signal" ] && return

  if [ -n "$HELD_CONN" ]; then
    # Another network was joined meanwhile.
    if [ "$conn" != "$HELD_CONN" ]; then let_go "another network is in use"; return; fi
    if [ "$signal" -ge -75 ]; then rm -f "$WEAK"; return; fi
    weak=$(($(cat "$WEAK" 2>/dev/null || echo 0) + 1))
    echo "$weak" > "$WEAK"
    [ "$weak" -lt 3 ] && return
    let_go "its signal is weak ($signal)"
    connect "$conn"; date +%s > "$ACTED"
    return
  fi

  [ "$signal" -lt -70 ] && return
  [ "$(since "$LET_GO")" -lt 3600 ] && return
  [ -n "$(bssid_of "$conn")" ] && return
  # Drops the Pi chose itself, in the last hour, and not by this script.
  from=$(since "$ACTED")
  [ "$from" -gt 3600 ] && from=3600
  drops=$(journalctl -t wpa_supplicant --since "@$(($(date +%s) - from + 1))" -o cat --no-pager 2>/dev/null \
    | grep -c "^$IFACE: CTRL-EVENT-DISCONNECTED .*reason=3 locally_generated=1")
  [ "$drops" -lt "$DROPS_TO_HOLD" ] && return
  name=$(nmcli -g 802-11-wireless.ssid connection show "$conn" 2>/dev/null)
  near=$(nmcli -t -e no -f BSSID,SIGNAL,SSID device wifi list ifname "$IFACE" --rescan no 2>/dev/null \
    | NAME="$name" awk '{rest = substr($0, 19); sub(/^[0-9]+:/, "", rest); if (rest == ENVIRON["NAME"]) n++} END {print n + 0}')
  [ "$near" -lt 2 ] && return

  # The note first: a hold without one would never be let go.
  echo "$conn $at $BOOT_ID" > "$HOLD_FILE" || return
  HELD_CONN="$conn"; HELD_BSSID="$at"
  if ! nmcli connection modify --temporary "$conn" 802-11-wireless.bssid "$at" > /dev/null 2>&1; then clear_hold; return; fi
  say "WiFi dropped $drops times in an hour, staying with access point $at"
  connect "$conn"; sleep 10
  date +%s > "$ACTED"
  online && return
  let_go "it does not answer"
  connect "$conn"
}

paused && exit 0
read_hold
read_route
if [ -n "$ROUTE_DEV" ]; then
  is_wifi "$ROUTE_DEV" || exit 0
  IFACE="$ROUTE_DEV"
  if online; then rm -f "$CYCLED"; settle; exit 0; fi
  # On a busy network the router can miss one round and be there all the same.
  # Connecting again would cut off every screen, so ask once more first.
  if ! unlinked; then
    sleep 10
    online && exit 0
  fi
  PROBLEM="Gateway unreachable"
else
  IFACE=$(nmcli -t -f DEVICE,TYPE device 2>/dev/null | awk -F: '$2 == "wifi" {print $1; exit}')
  [ -z "$IFACE" ] && exit 0
  [ "$(nmcli -t -f WIFI radio 2>/dev/null)" = "disabled" ] && exit 0
  # 39: disconnected by a person. The interface cycle below leaves the same
  # reason behind, so it does not count after one of ours.
  if [ ! -e "$CYCLED" ] && nmcli -g GENERAL.REASON device show "$IFACE" 2>/dev/null | grep -q '^39 '; then exit 0; fi
  # A Pi that is just starting, or is joining already, gets a moment to finish.
  # A held one does not: it is not going to find another access point.
  [ -z "$HELD_CONN" ] && sleep 20
  read_route
  [ -n "$ROUTE_DEV" ] && exit 0
  PROBLEM="WiFi is down"
fi

# The WiFi in use, or else the one used last. By UUID: a name can hold a colon.
WIFI_CONN=$(in_use)
[ -z "$WIFI_CONN" ] && WIFI_CONN=$(nmcli -t -f TIMESTAMP,UUID,TYPE,AUTOCONNECT connection show 2>/dev/null \
  | grep ':802-11-wireless:yes$' | sort -t: -k1,1nr | head -n 1 | cut -d: -f2)
[ -z "$WIFI_CONN" ] && exit 1

paused && exit 0
[ -n "$HELD_CONN" ] && let_go "$PROBLEM"
date +%s > "$ACTED"
say "$PROBLEM, attempting NM reconnect"
connect "$WIFI_CONN"; sleep 10
online && recovered "Reconnected via NM"

paused && exit 0
say "NM reconnect failed, cycling $IFACE"
touch "$CYCLED"
nmcli device disconnect "$IFACE" > /dev/null 2>&1; sleep 3
nmcli device connect "$IFACE" > /dev/null 2>&1
# The disconnect above also stops NetworkManager from trying by itself.
nmcli device set "$IFACE" autoconnect yes > /dev/null 2>&1; sleep 10
online && recovered "Reconnected via interface cycle"

paused && exit 0
date +%s > "$ACTED"
# With the router off for hours, the driver is not what is wrong.
[ "$(since "$RELOADED")" -lt "$RELOAD_EVERY" ] && exit 0
date +%s > "$RELOADED"
say "Interface cycle failed, reloading brcmfmac"
# A chip maker's part, brcmfmac_cyw on a Pi 5, keeps the driver in use. It goes
# first, and comes back with the driver.
read -ra HOLDERS <<< "$(lsmod | awk '$1 == "brcmfmac" {gsub(",", " ", $4); print $4}')"
if modprobe -r "${HOLDERS[@]}" brcmfmac; then DONE="Driver reloaded"; else DONE="Driver could not be reloaded"; fi
sleep 2; modprobe brcmfmac; sleep 15
connect "$WIFI_CONN"
date +%s > "$ACTED"
say "$DONE, connection attempt sent"
