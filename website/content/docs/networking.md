---
title: Networking
nextjs:
  metadata:
    title: Networking
    description: Set up remote access, reverse proxies, and multi-display deployments.
    alternates:
      canonical: /docs/networking
---

Home Screens runs as a local web server on your network. This guide covers how to access it from other devices, set up remote access, and secure your deployment.

---

## Default network setup

Home Screens runs a Next.js server on **port 3000** by default. Once installed, these URLs are available on your local network:

| URL | Purpose |
|---|---|
| `http://<ip>:3000/` | The editor on a laptop or tablet; a short page of links on a phone (see below) |
| `http://<ip>:3000/display` | Fullscreen kiosk view (what the display shows) |
| `http://<ip>:3000/display/<display-id>` | A specific display in a multi-display setup |
| `http://<ip>:3000/editor` | Configuration editor |
| `http://<ip>:3000/remote` | Mobile remote control |
| `http://<ip>:3000/chores` | Kid-facing chore view, never asks for a password |

Any device on the same LAN can reach these URLs. The display view is designed for the connected screen; the editor is designed for laptops and tablets, and the family remote for phones. Visiting the root URL (`/`) on a laptop or tablet opens the editor. On a phone-sized screen it shows a short page of links instead (the remote, the display, and `/chores` once a chore chart is on a screen) plus the editor's address to open on a laptop, because the editor needs a wider screen. Pi displays are unaffected, the kiosk launches Chromium directly at `/display`.

---

## Remote access to the editor

The editor is a standard web page, open `http://<pi-ip>:3000/editor` from any browser on your network. No app install is needed. It works best on a laptop or desktop. On a phone, use the family remote at `/remote` instead.

If password protection is enabled (Settings > Security), you will be prompted to log in before accessing the editor or any write API endpoint. The wall at `/display` never asks for the password: each display's browser is let in once and remembered. See [Which displays are let in](#which-displays-are-let-in).

---

## Custom port configuration

You can run the server on a port other than 3000.

### During installation

Pass the `--port` flag to the install script:

```bash
~/home-screens/scripts/install.sh --port 8080
```

### After installation

Changing the port takes three steps. Write the new port number, re-run the system setup step so the change is picked up, then restart:

```bash
echo 8080 > /opt/home-screens/current/data/port.conf
bash /opt/home-screens/current/scripts/upgrade.sh setup-system
sudo systemctl restart home-screens
```

{% callout type="warning" %}
Do not skip the `setup-system` line. Writing `port.conf` on its own looks like it worked, because nothing reports an error, but the server keeps running on the old port. The kiosk browser reads `port.conf` fresh on every boot, so the mismatch does not show up until the next reboot, when Chromium opens the new port, finds nothing listening, and the screen goes to a browser error page.
{% /callout %}

### Checking the current port

`port.conf` records what the port *should* be. To see what the server is actually running on, read the service file:

```bash
grep PORT /etc/systemd/system/home-screens.service
```

If `port.conf` does not exist, the default port 3000 is in use.

### Resetting to default

```bash
rm /opt/home-screens/current/data/port.conf
bash /opt/home-screens/current/scripts/upgrade.sh setup-system
sudo systemctl restart home-screens
```

### How the port is decided

The port is chosen **when `setup-system` runs**, in this order:

1. `PORT` environment variable (if set)
2. `data/port.conf` file
3. Default: **3000**

That value is then written into the `home-screens.service` file as `Environment=PORT=`, which is what the server actually reads at startup. The running server never re-reads `port.conf`, which is why a plain `systemctl restart` is not enough on its own.

The `data/port.conf` file is preserved across upgrades and deployments, and upgrades re-run `setup-system` for you.

---

## Network settings (Settings > Network)

The editor has a **Network** page under **Settings** that configures Wi-Fi, static IP, hostname, and connectivity diagnostics without SSH. It shells out to `nmcli` and `hostnamectl` on the Pi, Linux hosts with NetworkManager only. On other platforms the page shows an "unavailable" message explaining why.

Every network change that touches the **management interface**: the one your browser is currently talking to the Pi over, uses a two-phase commit. The editor asks you to confirm the warning, the server applies the change with a **60-second auto-rollback** scheduled against the previous settings, and the editor polls `GET /api/system/network/confirm` to prompt you when the new connection is working. If you don't confirm within 60 seconds (because the change cut off your session), the Pi reverts automatically. A connectivity watchdog timer (`wifi-watchdog.timer`) is paused during this window so it doesn't race the rollback.

### Wi-Fi

- **Available Wi-Fi networks**: **Scan** lists SSIDs with signal strength, security type, and an "already saved" flag. Scans are rate-limited to one per interface every 15 s (`GET /api/system/network/wifi/scan`).
- **Connect**: click a network, enter the password if required, confirm the disconnect warning if you're on Wi-Fi yourself. Supports open, WPA2, and WPA3 networks (`POST /api/system/network/wifi/connect`). Each adapter gets its own saved entry, named after the network and the adapter (`HomeNet (wlan1)`), so a USB adapter can join the network the built-in Wi-Fi is already on. Connecting again to a network you have saved updates that entry, password included.
- **Hidden networks**: **Connect to hidden network…** takes a typed-in name and password for a network that does not broadcast its name.
- **Saved networks**: list with the adapter each entry belongs to, autoconnect status, last-used timestamp, and passwords (readable only when editor auth is enabled, via `GET /api/system/network/wifi/saved?showPasswords=true`).
- **Forget**: `DELETE /api/system/network/wifi/saved` drops a saved entry. Forgetting the network your browser is connected through asks first, and names the address the Pi still answers on when it has another adapter.
- **Disconnect**: brings a saved connection down without deleting it (`POST /api/system/network/wifi/disconnect`). The same warning, with the same address hint, appears when it is the network you are browsing over.

### IP address

Each interface can be toggled between **DHCP (auto)** and **Static (manual)**. Manual mode requires `address`, `prefix` (CIDR bits), `gateway`, and optional `dns` array. Changes go through the same management-interface confirmation + 60 s rollback as Wi-Fi.

### Hostname

Sets the system hostname via `hostnamectl`, rewrites the `127.0.1.1` line in `/etc/hosts`, and restarts `avahi-daemon` so mDNS re-advertises under the new name. After this runs, your Pi is reachable at `http://<new-hostname>.local:3000`.

### Diagnostics

The **Diagnostics** panel pings the default gateway and `1.1.1.1`, and reports whether the `wifi-watchdog.timer` systemd unit is active. Useful first check when a display goes dark, gateway reachable + internet reachable narrows the problem to the Home Screens server; both unreachable points at the physical connection.

### Source-based routing

When a Pi has **two Wi-Fi interfaces** (common with USB adapters for range), Home Screens configures source-based routing so both interfaces remain reachable simultaneously. The hub refreshes the routing rules after every Wi-Fi or IP change via `ensureSourceRouting()`. Without this, Linux's default-route picking would hide one interface whenever both are up.

---

## Reverse proxy setup (nginx)

If you want to access Home Screens through a domain name or add HTTPS, place a reverse proxy in front of it. Here is an example nginx configuration:

```nginx
server {
    listen 80;
    server_name homescreens.example.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Not required. The display uses short 3s polls, not long-lived
        # connections, but a generous timeout is harmless.
        proxy_read_timeout 86400;
        proxy_send_timeout 86400;
    }
}
```

The `Upgrade` and `Connection` headers are included in case you use any WebSocket-based features in the future.

{% callout type="warning" %}
Behind a proxy, every request looks like it came from the proxy. Home Screens decides who a request came from using the actual network connection, not the `X-Forwarded-For` header, so with this config in front of it **every** visitor appears to be `127.0.0.1`. That breaks the IP allowlist described below. If you use both, set `HS_TRUSTED_PROXIES` in the service environment so the forwarded address is honored; see [Restrict access by IP](#restrict-access-by-ip).
{% /callout %}

---

## HTTPS with Let's Encrypt

If your Home Screens instance is reachable from the internet (or you want HTTPS on your LAN), use Certbot with nginx:

```bash
sudo apt install certbot python3-certbot-nginx
sudo certbot --nginx -d homescreens.example.com
```

Certbot will automatically modify your nginx config to listen on port 443 and redirect HTTP to HTTPS. Certificates renew automatically via a systemd timer.

For LAN-only setups, HTTPS is generally not required. The session cookie used for password protection is set with the `Secure` flag only when the connection is already HTTPS, so authentication works over plain HTTP on your local network.

---

## Remote display control

Home Screens includes a remote control system that lets you control the display from your phone, a script, or a home automation platform like Home Assistant.

### How it works

The server maintains an in-memory command queue. External clients push commands into the queue via the API. The display client polls `GET /api/display/commands` every 3 seconds, drains all pending commands, and executes them.

```
Phone / Home Assistant / Script
        |
        |  POST /api/display/wake
        v
   [Server command queue]
        |
        |  GET /api/display/commands (polled every 3s, every 1s while a phone's Control page is open)
        v
   Display executes command
```

### Available commands

Simple commands (no payload needed) can be sent via GET or POST:

| Command | Description |
|---|---|
| `/api/display/wake` | Wake the display from sleep |
| `/api/display/sleep` | Put the display to sleep |
| `/api/display/next-screen` | Advance to the next screen |
| `/api/display/prev-screen` | Go to the previous screen |
| `/api/display/reload` | Force-reload the display page |
| `/api/display/clear-alerts` | Dismiss all active alerts |

The GET endpoints are bookmarkable, so you can save them as shortcuts on your phone's home screen.

### If you have set a password

**Every** `/api/display/*` endpoint on this page needs a credential once you set a password under **Settings > Security**, including the simple GET commands above. Without one they return `401`. This catches people out: the commands work fine, then stop working the day a password is set, and nothing on the phone or in Home Assistant explains why.

Home Screens makes a **display key** for exactly this purpose. Find it under **Settings > Security > Display key**, where you can reveal, copy, and make a new one. There are two ways to send it:

```bash
# Header form, best for scripts and automations
curl -H 'Authorization: Bearer <token>' http://<ip>:3000/api/display/wake

# Query form, for links you want to bookmark on a phone
http://<ip>:3000/api/display/wake?token=<token>
```

The `?token=` form works only on `/api/display/*` URLs, deliberately, so the token cannot leak through browser history or referrer headers on other pages. A browser already logged in to the editor works too, since a valid session is accepted anywhere the key is.

The display key covers every command on this page. Only two of them save anything: switching profiles, and showing or hiding a module. The key cannot change the rest of your layout or your settings.

### Commands with payloads

These require a POST with a JSON body:

**Brightness**: set display brightness (0-100):

```bash
curl -X POST http://<ip>:3000/api/display/brightness \
  -H 'Content-Type: application/json' \
  -d '{"value": 50}'
```

Brightness works by fading a black layer over the page, not by changing the panel's backlight. At `0` the screen is drawn fully black; the monitor stays powered on and lit unless the display has **Switch the screen's power off too** turned on, in which case brightness `0` counts as asleep and the screen's power is cut too.

**Profile**: switch to a named profile:

```bash
curl -X POST http://<ip>:3000/api/display/profile \
  -H 'Content-Type: application/json' \
  -d '{"profile": "nighttime"}'
```

**Show or hide a module**: hide one module, or bring it back, by its id (the module's `id` in `GET /api/config`). Leave out `enabled` to flip it. It stays that way until something changes it again, including the editor:

```bash
curl -X POST http://<ip>:3000/api/display/module-enabled \
  -H 'Content-Type: application/json' \
  -d '{"moduleId": "clock-1", "enabled": false}'
```

**Go to screen**: jump straight to a screen by its name (or id) instead of stepping through the rotation. The display matches the name against its own screen list, ignoring case, and ignores names it doesn't have:

```bash
curl -X POST http://<ip>:3000/api/display/goto-screen \
  -H 'Content-Type: application/json' \
  -d '{"screen": "calendar"}'
```

**Keep the display on**: wake and hold off the sleep schedule, dim schedule, and idle behavior for a number of minutes (up to 24 hours). A plain `wake` during a scheduled window holds the display awake for its "After a wake-up" setting (5 minutes by default); use this when you want a specific, longer duration. An explicit `sleep` cancels the hold:

```bash
curl -X POST http://<ip>:3000/api/display/sleep-override \
  -H 'Content-Type: application/json' \
  -d '{"minutes": 480}'
```

**Alert**: display an overlay alert on the screen:

```bash
curl -X POST http://<ip>:3000/api/display/alert \
  -H 'Content-Type: application/json' \
  -d '{"type": "info", "title": "Dinner is ready!", "message": "Come to the kitchen", "duration": 30000}'
```

Alert types: `info`, `warning`, `urgent`. The `duration` field is in milliseconds; `0` keeps the alert up until someone dismisses it. Optional fields: `icon` (a short piece of text or an emoji shown just before the title, for example `"🍕"`) and `dismissible` (boolean).

The colored symbol beside an alert is chosen by its `type` and cannot be replaced. Setting `icon` to an icon name such as `"AlertTriangle"` prints those letters in front of your title rather than drawing anything.

Some things can call an address but cannot write the body: a camera system, a doorbell, a button, a bookmark. For those, put the words in the address instead. This works as a plain link (a `GET`) or as a `POST`:

```
http://<ip>:3000/api/display/alert?title=Dinner+is+ready&message=Come+to+the+kitchen&type=info
```

Use `+` or `%20` where a space goes. `duration`, `icon`, `dismissible`, `wake` and `display` can go in the address the same way.

### Camera alerts from UniFi Protect

UniFi Protect can put an alert on your screen whenever one of its alarms goes off, for example when a camera sees a person or someone rings the doorbell. Nothing else is needed in between.

1. In UniFi Protect, open **Alarm Manager** and pick an alarm, or make a new one. Give it a name you would like to read on the screen, such as "Someone is at the front door".
2. Under **Action**, add an action, choose **Webhook**, then **Custom Webhook**.
3. For the address, enter this, with your Home Screens address in place of `<ip>`:

   ```
   http://<ip>:3000/api/display/alert
   ```

4. Open **Advanced Settings** and switch the method to **POST**. Save.

That is all. Protect sends the alarm's name along with a `POST`, and Home Screens shows it as the alert. Under the name it says what the camera saw, such as "Person" or "Vehicle", or the name of someone Protect recognised.

**To see a picture too**, turn on **Use Thumbnails** in the same **Advanced Settings**. The alert then shows the picture the camera took.

To choose the words or the look yourself, add them to the address. This one shows a yellow warning for 20 seconds:

```
http://<ip>:3000/api/display/alert?title=Someone+is+at+the+front+door&type=warning&duration=20000
```

An address that carries its own `title` works with either method, so you can leave Protect on its default (`GET`). Only `POST` brings what the camera saw and the picture.

**If you have set a password**, Protect needs your display key (see [If you have set a password](#if-you-have-set-a-password)). The simplest way is to add it to the end of the address:

```
http://<ip>:3000/api/display/alert?token=<your display key>
```

With the `GET` method, Protect can instead send it as a custom header named `Authorization` with the value `Bearer <your display key>`, which keeps the key out of the address. Protect only offers custom headers for `GET`, so that way needs a `title` in the address.

**If nothing shows up:**

- Use the number address of your Home Screens computer (like `192.168.1.50`), not a name ending in `.local`.
- Protect's **Test** button may not send the same thing a real alarm does. Walk in front of the camera to try it for real.
- If your cameras are on their own network, your router has to let the Protect console reach Home Screens on port `3000`.
- Paste the address with a `title` into a web browser on your phone or computer. If the alert appears on the screen, Home Screens is fine and the problem is between Protect and Home Screens.

### Querying display status

The display reports its status to the server every 30 seconds and on any state change. Query it with:

```bash
curl 'http://<ip>:3000/api/display/status?display=kitchen'
```

Without `?display=`, the answer is the main display's status (the display with ID `main`, or the first one), or the one display's on a single-display install. A display that has not reported yet answers `null` rather than an error.

Response:

```json
{
  "currentScreen": { "index": 0, "id": "abc123", "name": "Main" },
  "screenCount": 3,
  "activeProfile": null,
  "profileScheduled": false,
  "displayState": "active",
  "timestamp": 1711300000000,
  "reportedViewport": { "width": 1080, "height": 1920 },
  "hwStats": {
    "piModel": "Raspberry Pi 4 Model B Rev 1.5",
    "cpuModel": "Cortex-A72",
    "cpuCores": 4,
    "cpuTempC": 52.1,
    "load1": 0.4, "load5": 0.3, "load15": 0.25,
    "throttled": { "raw": "0x0", "active": false, "underVoltage": false, "previouslyThrottled": false },
    "memoryTotal": 4045000704,
    "memoryFree": 2100000000,
    "diskTotal": 31000000000,
    "diskFree": 24000000000,
    "kioskUpdater": true,
    "kioskVersion": "1.13.0",
    "packages": { "chromium": "1:141.0.7390.54-1~deb12u1", "labwc": "0.8.4-1", "kanshi": "1.7.0-1", "wlopm": "0.1.0-1" },
    "packagesCheckedAt": "2026-10-10T03:12:00Z",
    "reportedAt": "2026-10-10T18:00:00.000Z"
  }
}
```

The `displayState` field is one of: `active`, `dimmed`, or `asleep`. `hwStats` is present only when a per-Pi reporter is posting to the hub. Memory and disk figures are raw byte counts, and CPU load is reported as 1/5/15-minute load averages rather than a percentage. `packages` lists the installed versions of the programs the kiosk runs, and `packagesCheckedAt` when the Pi last looked for newer ones. Display-only Pis run `scripts/reporter.sh` on a 30-second systemd timer and POST to `/api/display/hw-stats` (adoption-gated, no bearer token, the display-only Pi just has to appear in the hub's displays registry).

### Home Assistant integration

For the full setup, every command as a ready-made `rest_command`, voice sentences for Assist ("show the calendar", "tell everyone dinner is ready"), family Q&A sensors, and chore check-off by voice, copy the two-file package in the **[Voice Control guide](/docs/voice-control)**. The short version, if you just want a command or two, is the [RESTful Command](https://www.home-assistant.io/integrations/rest_command/) integration:

```yaml
rest_command:
  homescreens_wake:
    url: "http://192.168.1.100:3000/api/display/wake"
    method: GET
    headers:
      authorization: !secret homescreens_auth
  homescreens_sleep:
    url: "http://192.168.1.100:3000/api/display/sleep"
    method: GET
    headers:
      authorization: !secret homescreens_auth
  homescreens_next:
    url: "http://192.168.1.100:3000/api/display/next-screen"
    method: GET
    headers:
      authorization: !secret homescreens_auth
  homescreens_alert:
    url: "http://192.168.1.100:3000/api/display/alert"
    method: POST
    content_type: "application/json"
    headers:
      authorization: !secret homescreens_auth
    payload: '{"type": "info", "title": "{{ title }}", "message": "{{ message }}"}'
```

Add the header value to Home Assistant's `secrets.yaml`, including the word `Bearer`, since `!secret` substitutes the whole value:

```yaml
homescreens_auth: "Bearer your-display-key-here"
```

If you have not set a Home Screens password the `headers` blocks are simply ignored, so it is safe to include them from the start. The display key exists before any password does, under **Settings > Security > Advanced network access**, so copy the real key into `secrets.yaml` now and it keeps working the day you set a password. Changing the password, turning it off and on again, or resetting it (`scripts/reset-password.sh`) all keep the key; only **Make a new key** makes a new one. If something is still sending an old key, the Display key panel says which address tried it and when.

Then use these in automations, scripts, or dashboards.

---

## Multi-display setup

Home Screens supports a multi-display deployment where one server drives any number of Raspberry Pi displays, each with its own screens, layout, dimensions, rotation, and active profile, all served from one config file. Display-only Pis run only Chromium and the kiosk launcher (no Node.js) and are installed with `--display-only --backend <hub-url>`. See the dedicated **[Multi-display guide](/docs/multi-display)** for the install flow, the adoption flow in the editor's **Per display > All displays** page, per-display API targeting, and troubleshooting.

---

## Wi-Fi reliability

The install script applies several Wi-Fi reliability hardening measures for Raspberry Pi deployments, especially important for headless displays on mesh networks:

- **Infinite autoconnect retries**: NetworkManager's default of 4 retries can leave a headless display permanently offline; the installer sets unlimited retries
- **Disabled scan MAC randomization**: random MACs confuse mesh access points and can prevent reconnection
- **Disabled IPv6 on Wi-Fi**: the Broadcom Wi-Fi driver (`brcmfmac`) handles IPv6 multicast poorly, which can cause intermittent drops
- **Masked suspend/hibernate**: `brcmfmac` cannot recover Wi-Fi after suspend, so power management sleep states are disabled
- **Connectivity watchdog**: a timer checks connectivity every 2 minutes and escalates through three recovery steps: NetworkManager reconnect, interface cycle, and driver reload. It leaves alone a Pi on a cable, and Wi-Fi you turned off or disconnected yourself
- **Staying with one access point**: a Pi between two access points of a mesh network can keep leaving one that works to try the other. If it drops its Wi-Fi that way three times in an hour, the watchdog keeps it on the access point it is using. It lets go when that access point stops answering or gets weak, and after a restart

These changes are applied automatically by the full install and by the pre-built image. No manual configuration is needed.

Display-only Pis get them from the hub, with the update they check for every hour. One that was set up before this gets them about an hour after the update itself. The watchdog starts right away, and the settings for NetworkManager and the Wi-Fi driver take effect the next time the Pi restarts. If you turn the watchdog off on a display (`sudo systemctl disable --now wifi-watchdog.timer`), later updates leave it off.

### Offline indicator

When the display loses network connectivity, a Wi-Fi-off icon appears at the lower-right corner of the screen. The indicator uses a 3-second debounce to avoid flashing during brief Wi-Fi blips. It clears immediately when connectivity is restored.

---

## Firewall considerations

Home Screens only needs one port open (default 3000). The server binds to `0.0.0.0`, so it accepts connections from any device on the network.

### Raspberry Pi (ufw)

If you have `ufw` enabled:

```bash
sudo ufw allow 3000/tcp
```

Or for a custom port:

```bash
sudo ufw allow 8080/tcp
```

### Restricting access to LAN only

If your device has a public IP and you only want LAN access:

```bash
sudo ufw allow from 192.168.0.0/16 to any port 3000
sudo ufw allow from 10.0.0.0/8 to any port 3000
```

### Ports used

| Port | Direction | Purpose |
|---|---|---|
| 3000 (or custom) | Inbound | Home Screens web server |
| 443 / 80 | Outbound | API calls to external services (weather, calendars, stocks, etc.) |

No inbound ports beyond the web server port are required. All external service communication is outbound only, handled by the server-side API proxy.

---

## Security best practices

Home Screens is made for a network you trust: your own home Wi-Fi, where everyone who can connect is family. If guests, staff or customers share the network, set a password. It keeps the editor, the family remote and the wall itself to the people and displays you have let in. It does not cover the kids' chores page, which stays open to anyone on the network, and it is not built to hold against someone determined who is already on your network; for that, put Home Screens on a network of its own.

Password protection is **off by default**. Until you set one, anyone on your network can change your settings, edit your Wi-Fi details, restart the Pi, and install a different version. Your API keys are never readable, but everything else is open. On a normal home network that is usually fine; if you share the network more widely, start here. Backing up your API keys and connected accounts is the one thing that always needs a password, since without one the hub cannot tell you from anyone else on the network.

### Enable password protection

Set a password in the editor under **Settings > Security**. When enabled:

- The editor (`/editor`) requires login
- All write API endpoints (`PUT`, `POST`, `PATCH`, `DELETE`) require a session cookie. The writes a wall makes (ticking a to-do, adding to a list, putting a recipe on the menu, leaving a note, running a timer, adding an event once the household allows it, posting status) also take a display that has been let in, or the display key. A few `POST` endpoints are let through with no credential and decide for themselves: the chore toggle (`/api/chores`), the bonus-chore grab (`/api/chores/grab`), the reward redeem (`/api/rewards`), the reward goal (`/api/rewards/goal`) and the grown-up code check (`/api/grown-up-code/unlock`), which are intentionally public on the LAN so the kid-facing `/chores` view keeps working without a password; `/api/display/claim`, where a wall with no cookie asks to be let in; `/api/display/hw-stats`, checked by display name instead; the plugin proxy (`/api/plugins/proxy/*`), which asks for display access itself; and `/api/auth/login` and `/api/auth/logout`
- Sensitive GET endpoints (secrets, system settings, backups) require authentication
- Every display-control endpoint (`/api/display/*`) requires a login, the display key (described under [Remote display control](#if-you-have-set-a-password)), or a display that has been let in. The exceptions: the endpoints a Pi's own scripts call (`hw-stats`, `power-state`, `kiosk-bundle`, `kiosk-bootstrap`) are checked by display name, answering only a display that has been added; `POST /api/display/claim` is open, since a wall asking to be let in has nothing to show yet; and the walls list (`/api/display/walls`) takes a login only
- The wall (`/display`) shows only on a display that has been let in, or in a browser where you are signed in. See [Which displays are let in](#which-displays-are-let-in)
- The kid-facing `/chores` view remains accessible without login and can read chore definitions, members, completions, and reward balances over the LAN
- Read-only data endpoints (weather, calendar, etc.) answer a display that has been let in, the display key, or a login

Password protection is the right default for most LANs. If you want to lock things down further, including the kids' chores page, add an IP allowlist on top as described below.

### Which displays are let in

With a password set, Home Screens remembers each display's browser once it has been let in, and from then on that display just works: through restarts, updates, a new password and a new display key. A browser that has not been let in sees "This wall needs to be let in" and nothing of your screens.

A display is let in without anyone clicking anything when it is:

- **The screen plugged into the hub itself.**
- **A new display-only Pi you add.** It waits under its new name, and clicking **Add** in **Settings > Displays** lets it in.
- **On a network you listed** under Allowed networks with **Let displays on these networks in without asking** turned on.
- **Already showing when you first set a password.** Displays that are switched off at that moment ask to be let in when they come back.
- **One of your displays in the 30 days after updating** to the version that introduced this. The 30 days start the first time the hub runs that version with a password already set; a hub that had no password then has no such window. A restore that brings back the password on a rebuilt hub starts the same 30 days, from the restore. Displays that were on during the update carry over by themselves. Any other browser asking for one of your displays, such as one that was off, is let in on its first visit, up to six per display that way, counted for good (removing one does not free its place); a seventh waits for **Let in**. The editor marks those first-visit ones **Let in by itself** so you can check each is yours.

Anything else waits until you click **Let in** next to it in **Settings > Displays**. To look at the wall from your own laptop, sign in; that shows it for as long as you stay signed in and does not add a display. If you do want that browser to be a display (an old tablet on a shelf, say), tap **Keep as a wall** on the line that appears at the bottom for the first twenty seconds, and it goes on showing after you sign out. Each display's own page lists where it is showing, with **Remove** next to each one; with only one display, that list is on **Settings > Displays** itself. A removed browser stops showing the wall and has to be let in again (the 30 days never take it back), except the screen plugged into the hub and a display on an allowed network with **Let displays on these networks in without asking** on: those come back the next time that browser opens the wall.

A display is remembered by a cookie in its browser, so one whose browser data is wiped (a re-flashed SD card, a browser reset) asks to be let in again. If a display's browser forgets its cookies every time it restarts, list its network under Allowed networks instead.

Scripts and Home Assistant keep using the display key exactly as before. The key does not open the wall page itself, though: `/display` is shown only to a browser holding a wall cookie that has been let in, or to someone signed in. So anything that loads `/display` (a kiosk app on a tablet, a screenshot tool that feeds an e-ink screen) is a wall like any other. It has to keep cookies like a browser and be let in once; one that forgets them between visits only works from an allowed network with **Let displays on these networks in without asking** on.

If something else on the hub forwards requests to Home Screens (a reverse proxy, a tunnel), make sure it sends `X-Forwarded-For`, as the nginx example on this page does. That header is how Home Screens tells the proxy's visitors from the screen plugged into the hub. A proxy that adds no forwarding header at all makes every visitor look like the hub's own screen, and they are let in. The Docker image has no screen of its own and never lets one in this way (`HS_NO_HUB_SCREEN=1`).

### Restrict access by IP

In addition to (or instead of) a password, Home Screens can gate every route on the server by the caller's IP address. The editor surfaces this under **Settings > Security > Allowed networks** and it has two independent toggles, both opt-in and both off by default.

**Let displays on these networks in without asking.** Add your LAN subnets (for example `192.168.1.0/24`) and turn on the first toggle. A display on one of those networks is then let in the first time it opens the wall, with no click in the editor, and stays let in if you later turn the toggle off. Scripts on those networks can also read display data and send the `GET` form of the simple commands such as `/api/display/wake` with no display key; a `POST` from a script still needs the display key or a session, because the password check in front of every write runs first. The one exception is the plugin proxy (`POST /api/plugins/proxy/*`), which that check lets through and which then accepts a caller on these networks like any other display read. The editor and the family remote still ask for the password; this toggle never skips the login.

**Only allow these networks.** The second toggle is the harder wall. When enabled, Home Screens blocks every non-allowlisted IP from every route except `/login`, `/api/auth/status` and `/api/health` (which says only what is running and whether it can save, see the [API reference](/docs/api#is-the-hub-up)); API callers receive `403 JSON`, browsers are redirected to the login page, which shows an "Access restricted" note. The check runs before the password gate, so an attacker who somehow knows the password still can't get in. Enabling the toggle from a client whose own IP is not in the allowlist returns `409 Conflict` without saving, the UI then shows a lockout warning and a **Save anyway** button for the rare case where you really want to lock yourself out immediately. The screen plugged into the hub opens the wall from `127.0.0.1`, which a home range like `192.168.1.0/24` does not cover, so a list without `127.0.0.1` is also answered with `409` when that screen has been let in, and the editor offers **Add it and save**. It is never let through on its own: behind a reverse proxy on the same box every visitor arrives as `127.0.0.1`.

**CIDR entries.** Every entry is CIDR-validated: `a.b.c.d/prefix`, prefix between `0` and `32`, no leading-zero octets (so `01.168.1.0/24` is rejected, matching Node's `net.isIPv4()` behavior). Garbage entries in a hand-edited `data/auth.json` are skipped rather than matched, bad data fails safe instead of silently matching `0.0.0.0/24`.

**Scope and caveats.**
- **IPv4 only.** Home Screens normalizes IPv4-mapped IPv6 before matching (it reads `::ffff:127.0.0.1` as `127.0.0.1`) but cannot match raw IPv6 addresses like `::1` or `fe80::...`. If your clients connect over IPv6, the allowlist will block them and the editor shows a dedicated warning so you know to switch the client to IPv4 (or leave the restriction off). The caller's detected IP is always displayed in the settings panel so you can verify what the server sees.
- **Forwarded headers are ignored by default.** Home Screens works out who a request came from using the address of the actual network connection, and overwrites any `x-forwarded-for` or `x-real-ip` header the caller supplied, so an attacker cannot spoof their way past the allowlist. The trade-off is that a reverse proxy hides the real client: put the [nginx config above](#reverse-proxy-setup-nginx) in front and every request appears to come from `127.0.0.1`, which makes the allowlist match everyone or no one. To use both together, set `HS_TRUSTED_PROXIES` to a comma-separated list of your proxy's exact IP addresses. Home Screens then trusts the forwarded chain from those addresses only. The same applies to login rate limiting, which otherwise buckets every attempt together.

  Add it as a systemd override rather than editing the service file directly, because upgrades rewrite the service file and would discard your change:

  ```bash
  sudo systemctl edit home-screens
  ```

  Then add these two lines, and restart with `sudo systemctl restart home-screens`:

  ```ini
  [Service]
  Environment=HS_TRUSTED_PROXIES=127.0.0.1
  ```
- **Lockout recovery.** If you lock yourself out (e.g. your router handed you a new DHCP lease and the old IP was the only one in the list), SSH into the server and either edit `data/auth.json` to add your new IP, or delete the `ipAllowlist` array entirely, the feature fails open when the list is empty.
- **In Docker.** Set `HS_TRUSTED_PROXIES` under `environment:` in the compose file and run `docker compose up -d`. Docker Desktop, rootless Docker and Podman usually pass every visitor on as one address, so a list cannot tell devices apart unless a proxy named in `HS_TRUSTED_PROXIES` sits in front or the container uses `network_mode: host`; the Security page warns when the address it sees is the container's gateway. To recover from a lockout, edit `auth.json` in the `data` folder on the Docker computer. See [Running in Docker](/docs/docker#addresses).
- **Allowlist survives password changes.** Setting, changing, clearing, or disabling the editor password no longer drops the IP allowlist, the restriction stays in force even during a password reset.
- **Audit logged.** Every change to the allowlist or either toggle emits an `ip_allowlist_change` audit event so you can spot unexpected edits in the audit log.

### Requests from other websites

Whether or not you set a password, Home Screens refuses any request that changes something
(`POST`, `PUT`, `PATCH`, `DELETE` under `/api/`) when the browser says it came from a
different site. This is separate from the password and from the IP allowlist, and it is
always on.

It covers a case the others do not. "Anyone on my home network is trusted" is a reasonable
position for a device on your own wifi, but it says nothing about a web page someone in the
house happens to open. A page on any site can tell a browser to send a request to your hub,
and browsers do not always ask permission first. That page can never read the answer, but
without this check the request would still take effect.

Browsers attach an `Origin` header to those requests and page code cannot fake it, so this is
the one signal that reliably tells them apart. Requests with no `Origin` at all, `curl`, the
per-Pi reporter script, anything not a browser, are unaffected, because a browser cannot
produce one.

**If you use a reverse proxy** that rewrites the `Host` header and does not pass
`X-Forwarded-Host`, requests from your own address may be refused with
`{"error": "Access denied", "reason": "cross_origin"}`. Set `HS_ALLOWED_ORIGINS` to the
address you actually visit, comma-separated for more than one, using the same systemd
override shown above:

```
Environment=HS_ALLOWED_ORIGINS=https://home.example.com
```

### Keep API keys server-side

API keys are stored in `data/secrets.json` and never sent to the browser. All external API calls go through server-side proxy routes under `/api/`. This means even if someone on your network accesses the display URL, they cannot extract your API keys from the page source or network requests.

### Avoid exposing to the internet

Home Screens is designed for local network use. If you need remote access, consider:

- A **VPN** (WireGuard, Tailscale) to access your home network securely
- An **SSH tunnel** for temporary access: `ssh -L 3000:localhost:3000 pi@your-pi`. Use it for the editor. A tunnel adds no forwarding header, so the hub takes every request through it as coming from its own screen, and opening `/display` that way lets your laptop's browser in as a wall. If that happens, remove it under **Settings > Displays** afterwards; opening the wall through the tunnel again lets it straight back in.
- A reverse proxy with HTTPS and strong authentication if you must expose it publicly

### Backup sensitive data

The `data/` directory contains your configuration, API keys, authentication state, and Google OAuth tokens. These files are excluded from deploys and git by default.

**The simplest reliable advice is to back up the whole `data/` directory.** Everything Home Screens owns lives there, so copying the folder cannot miss anything, and new files added by future versions are covered automatically.

```bash
# Back up everything
tar -czf home-screens-backup.tar.gz -C /opt/home-screens/current data
```

If you would rather pick files individually, these are the ones that matter:

```bash
data/config.json                 # Screen configuration
data/secrets.json                # API keys
data/auth.json                   # Password hash and session secret
data/google-tokens.json          # Google OAuth tokens
data/google-picker-tokens.json   # Google Photos sign-in
data/onedrive-tokens.json        # OneDrive photo sign-in
data/icloud-accounts.json        # iCloud calendar sign-ins (app-specific passwords)
data/plugins/                    # Installed plugins themselves
data/plugin-tokens/              # Plugin account connection tokens
data/plugin-member-tokens.json   # Each person's own plugin sign-ins
data/plugin-secrets/             # Plugin credentials
data/port.conf                   # Custom port (if set)
data/family.json                 # Family members and groups
data/meals.json                  # Meal planner data (saved meals, weekly plan, grocery list)
data/chores.json                 # Chore definitions
data/chore-completions.json      # Chore history: who did what, and when
data/rewards.json                # Chore rewards data (definitions, balances, redemptions)
data/todos.json                  # Shared to-do lists
data/notes.json                  # Family notes board
data/day-notes.json              # Day notes drawn on the calendars
<!-- unreleased: hide an event -->
data/hidden-events.json          # Events the family chose not to show
<!-- /unreleased -->
data/timetables.json             # School timetables
data/routines.json               # Saved timer routines
data/custom-icons/               # The family's own icons
data/backup-state.json           # Backup reminder tracking
```

Two of these are easy to miss and painful to lose. Chore history lives in `data/chore-completions.json`, **not** in `chores.json`, and reward balances are calculated from it, so skipping it wipes everyone's earned rewards. And `data/plugins/` holds the installed plugins themselves; a copy of the files without it brings every plugin module on your screens back empty. (A backup from **Settings > Backups & data** carries the plugins for you.)

The editor also supports full household backups under **Settings > Backups & data**.
