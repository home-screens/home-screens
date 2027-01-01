#!/bin/bash
# WiFi watchdog for Home Screens display. A timer runs it every two minutes.
# It looks after the WiFi the Pi depends on, and leaves alone a Pi on a cable,
# WiFi somebody turned off or disconnected, and a network change under way.
LOG_TAG=wifi-watchdog
STATE_DIR="${WIFI_WATCHDOG_STATE_DIR:-/run}"
# Written by the editor during a network change (lib/network-commands.ts):
# the time, in milliseconds, until which to stand down.
PAUSE_FILE="${WIFI_WATCHDOG_PAUSE_FILE:-/tmp/home-screens-network-change}"
CYCLED="${STATE_DIR}/wifi-watchdog-cycled"
RELOADED="${STATE_DIR}/wifi-watchdog-reloaded"
RELOAD_EVERY=600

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

recovered() { rm -f "$CYCLED"; say "$1"; exit 0; }

paused && exit 0
read_route
if [ -n "$ROUTE_DEV" ]; then
  is_wifi "$ROUTE_DEV" || exit 0
  if online; then rm -f "$CYCLED"; exit 0; fi
  IFACE="$ROUTE_DEV"
  PROBLEM="Gateway unreachable"
else
  IFACE=$(nmcli -t -f DEVICE,TYPE device 2>/dev/null | awk -F: '$2 == "wifi" {print $1; exit}')
  [ -z "$IFACE" ] && exit 0
  [ "$(nmcli -t -f WIFI radio 2>/dev/null)" = "disabled" ] && exit 0
  # 39: disconnected by a person. The interface cycle below leaves the same
  # reason behind, so it does not count after one of ours.
  if [ ! -e "$CYCLED" ] && nmcli -g GENERAL.REASON device show "$IFACE" 2>/dev/null | grep -q '^39 '; then exit 0; fi
  # A Pi that is just starting, or is joining already, gets a moment to finish.
  sleep 20
  read_route
  [ -n "$ROUTE_DEV" ] && exit 0
  PROBLEM="WiFi is down"
fi

# The WiFi in use, or else the one used last. By UUID: a name can hold a colon.
WIFI_CONN=$(nmcli -t -f UUID,TYPE,DEVICE connection show --active 2>/dev/null \
  | awk -F: -v dev="$IFACE" '$2 == "802-11-wireless" && $3 == dev {print $1; exit}')
[ -z "$WIFI_CONN" ] && WIFI_CONN=$(nmcli -t -f TIMESTAMP,UUID,TYPE,AUTOCONNECT connection show 2>/dev/null \
  | grep ':802-11-wireless:yes$' | sort -t: -k1,1nr | head -n 1 | cut -d: -f2)
[ -z "$WIFI_CONN" ] && exit 1

paused && exit 0
say "$PROBLEM, attempting NM reconnect"
nmcli connection up uuid "$WIFI_CONN" > /dev/null 2>&1; sleep 10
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
# With the router off for hours, the driver is not what is wrong.
NOW=$(date +%s)
LAST=$(cat "$RELOADED" 2>/dev/null)
[ -n "$LAST" ] && [ $((NOW - LAST)) -lt "$RELOAD_EVERY" ] && exit 0
echo "$NOW" > "$RELOADED"
say "Interface cycle failed, reloading brcmfmac"
# A chip maker's part, brcmfmac_cyw on a Pi 5, keeps the driver in use. It goes
# first, and comes back with the driver.
read -ra HOLDERS <<< "$(lsmod | awk '$1 == "brcmfmac" {gsub(",", " ", $4); print $4}')"
if modprobe -r "${HOLDERS[@]}" brcmfmac; then DONE="Driver reloaded"; else DONE="Driver could not be reloaded"; fi
sleep 2; modprobe brcmfmac; sleep 15
nmcli connection up uuid "$WIFI_CONN" > /dev/null 2>&1
say "$DONE, connection attempt sent"
