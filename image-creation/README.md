# Home Screens - Raspberry Pi Image Builder

This directory contains scripts for building a custom Raspberry Pi image pre-loaded with Home Screens.

## Which build do I want?

Two supported paths. Both run the same stage scripts (`scripts/01-*` through `scripts/99-*`), so there is only one set of build logic to maintain.

| | CI build (chroot) | Manual build (on a Pi) |
|---|---|---|
| **Use for** | Releases | Hardware bring-up, debugging a real board |
| Runs on | Any arm64 Linux host | The Raspberry Pi itself |
| Entry point | `build-image-ci.sh` | `build-image.sh --img` |
| Needs hardware | No | Yes, plus an SD card reader |
| App source | Pre-built tarball (`HS_TARBALL`) | Release download or local build |
| Produces | `.img.xz` directly | An SD card you `dd` and shrink by hand |
| Time | ~40 min unattended | ~30 min plus manual imaging steps |

The manual path is not deprecated. It is the only path that boots real hardware, so it is where you confirm the display stack actually comes up. The CI path cannot do that — a chroot has no kernel, no GPU, and no display.

## CI build (chroot)

Produces a flashable image with no Pi and no SD card involved. This is what runs on every release tag (`.github/workflows/release.yml`).

```bash
# Host deps (Debian/Ubuntu, arm64 only)
sudo apt-get install -y parted dosfstools e2fsprogs zerofree xz-utils curl

sudo ./image-creation/build-image-ci.sh \
  --version v1.2.3 \
  --tarball home-screens-v1.2.3.tar.gz
```

Output lands in `image-creation/out/` as `home-screens-<version>.img.xz` plus a `.sha256` sidecar.

**Requires an arm64 host.** Pi arm64 binaries run natively there, which is why the in-chroot `npm run build` is fast. There is no qemu path; the script fails early on x86 rather than dying with `exec format error`.

### How it works

1. Downloads a pinned Raspberry Pi OS Lite arm64 image and verifies its SHA-256
2. Grows the copy to 6GiB (`truncate`, `parted resizepart`, `resize2fs`)
3. Loop-mounts it, binds `/dev`, `/proc`, `/sys`, and a fresh tmpfs on `/run`
4. Copies in working DNS and a `policy-rc.d` stub so apt doesn't try to start services
5. Chroots in and runs `build-image.sh --img --target pi5` with `HS_CHROOT=1`
6. Removes build inputs, restores the image's own resolv.conf
7. Unmounts, `zerofree`s the free space, compresses

### Options

| Flag | Purpose |
|------|---------|
| `--version VER` | Version string for the output filename (required) |
| `--tarball PATH` | Pre-built release tarball to install |
| `--tarball-sha256 HEX` | Verify the tarball before installing |
| `--target NAME` | Platform label: `pi5` (default), `pi4`, `pizero2`, `pi` |
| `--size-mb N` | Work image size in MiB (default 6144) |
| `--keep-work` | Leave the work image and mounts for inspection |
| `--skip-xz` | Produce a raw `.img` without compressing |

### Publishing an image

The release workflow attaches the image to its release as soon as it is built, so
a tagged release (a beta and a release candidate included) has its `.img.xz` and
checksum without anyone stepping in. The image is also kept as the `pi-image`
artifact on the run for 30 days, which is the only place a manual run's image lands.

A green build proves the filesystem, not the device: two images shipped with every
finalize check passing, one with a kiosk that never started and one with no sudo
grant. So the job summary lists what to try on a real Pi with a screen once the
image is out: first and second boot, WiFi from the editor, from `wifi.txt` and typed
into Raspberry Pi Imager, a settings save across reboot, SSH and `sudo -k -n true`,
an update to the previous release and back, and a power pull during an update.

If the image turns out broken, fix the stage scripts and run the Release workflow
by hand with `rebuild_from_tag` and `attach`: it re-cuts the image from the
release's own tarball and replaces the one on the release. Leave `attach` off to
try the rebuilt image from the run's artifact first.

### The list Raspberry Pi Imager reads

`scripts/imager-list.mjs make` turns the finished image into `imager.json`, which
Imager needs to offer Home Screens by name and to ask for the name, WiFi and
password. The image job puts it on the release beside the image, and
`https://homescreens.dev/imager.json` (`website/public/_redirects`) forwards to
the one on the latest stable release. Nothing is updated by hand:

- A new stable release starts out with the list from the one before, since its own
  image is hours away. The image job then replaces it. If the image build fails,
  families keep getting the version before.
- A rebuilt image (`rebuild_from_tag` with `attach`) replaces the list too, since
  the checksums change with the image.
- The job ends by reading the public address and fails if it does not offer the new
  version, or if the image is not the size the list says.

Every release candidate has a list of its own, so an image can be tried the way a
family gets it before the stable release. Open this in a browser:
`rpi-imager://open?repo=https://github.com/home-screens/home-screens/releases/download/<tag>/imager.json`

To take back a bad image, put the previous list on the latest release:

```bash
gh release download <previous tag> --pattern imager.json
gh release upload <latest tag> imager.json --clobber
```

### What the image does with Imager's answers

WiFi is read by `wifi-provision.sh`. The name, time zone and login are read by
`imager-settings.py`, before cloud-init sees the same file. The login always
belongs to `hs`, whatever username was typed. Both scripts are written by
`scripts/99-finalize.sh` and tested in `scripts/__tests__/`.

### Bumping the base OS

Three values at the top of `build-image-ci.sh` move together. Note the release directory is dated a day *after* the image inside it:

```bash
BASE_IMAGE_DIR_DATE="2026-06-19"   # the directory under images/
BASE_IMAGE_DATE="2026-06-18"       # the .img.xz filename
BASE_IMAGE_SHA256="acff736c..."    # from the .sha256 sidecar next to the image
```

## The HS_CHROOT contract

`HS_CHROOT=1` tells the stage scripts there is no running init, no real hardware, and that the root filesystem being modified is not the one the process booted from. `/proc`, `/sys` and `/dev` are the **build host's**, so anything reading or writing them is talking to the wrong kernel.

Under `HS_CHROOT=1` a stage must not:

- start, restart, or reload a service (`systemctl enable` is fine, it only writes symlinks)
- call `hostnamectl` / `timedatectl` / `localectl` (they need D-Bus)
- apply sysctl settings, or read `/proc/device-tree`, `findmnt`, `lsblk`
- power off the machine

Work that genuinely needs a kernel belongs in `firstboot.sh`, which runs on the device.

**Stages branch on "is there a kernel I can talk to", never on "am I in CI".** That keeps both paths running identical code except where the environment genuinely differs, which is what stops them drifting apart.

When adding to a stage script, check for new violations:

```bash
grep -nE 'hostnamectl|timedatectl|localectl|sysctl|udevadm|systemctl (start|restart|daemon-reload)|findmnt|lsblk|growpart|modprobe|/proc/sys' image-creation/scripts/*.sh
```

---

## Manual build (on a Raspberry Pi)

### Prerequisites

1. Fresh Raspberry Pi OS Lite (64-bit) installed on SD card
   - Download from https://www.raspberrypi.com/software/operating-systems/
2. Pi connected to network (Ethernet recommended)
3. SSH access enabled

### Building on a Raspberry Pi

```bash
# SSH into your Pi
ssh pi@raspberrypi.local

# Distribution build (one-liner, no clone needed)
curl -fsSL https://raw.githubusercontent.com/home-screens/home-screens/main/image-creation/build-image.sh | sudo bash -s -- --img

# Development build (keeps build tools, good for testing)
curl -fsSL https://raw.githubusercontent.com/home-screens/home-screens/main/image-creation/build-image.sh | sudo bash
```

Or clone the repo first if you want to inspect scripts or use `HS_LOCAL`:

```bash
# Install prerequisites (bare Trixie Lite doesn't include git)
sudo apt update && sudo apt install -y git

git clone https://github.com/home-screens/home-screens.git
cd home-screens/image-creation

# Build from a specific release tag
sudo HS_BRANCH=v1.0.0 ./build-image.sh --img

# Development: use local repo instead of downloading from GitHub
sudo HS_LOCAL=true ./build-image.sh
```

## Build Stages

| Stage | Script | Description |
|-------|--------|-------------|
| 01 | `01-base-setup.sh` | Hostname, user, SSH, locale, timezone |
| 02 | `02-package-cleanup.sh` | Remove unnecessary packages, disable services |
| 03 | `03-install-deps.sh` | Node.js, Chromium, labwc, fonts, Plymouth |
| 04 | `04-install-app.sh` | Download release tarball, install, configure |
| 05 | `05-configure.sh` | Service restart (optimizations handled by setup-system in stage 04) |
| 99 | `99-finalize.sh` | Distribution cleanup (`--img` only) |

## How It Works

The build process downloads a pre-built release tarball from GitHub and uses the existing `scripts/upgrade.sh setup-system` for application-level configuration. The image-creation scripts handle:

1. **OS preparation** — Hostname (`home-screens`), user (`hs`), locale, SSH
2. **Package management** — Install display stack (Chromium, labwc), remove bloat
3. **App installation** — Download release tarball or build from local source, then write the seed `config.json` (the tarball ships none) so `setup-system` and first boot have a file to fill in
4. **System setup** — Delegates to `upgrade.sh setup-system` for services, kiosk, Plymouth, autologin
5. **Optimization** — Volatile journal, zram swap, tmpfs mounts, boot speed
6. **Finalize** — Clear caches, SSH keys, machine-id, first-boot service

## Creating a Distributable Image (manual path only)

These steps are for the on-Pi build. The CI build produces a compressed image
directly and needs none of them.

After running `./build-image.sh --img`:

### 1. Shutdown the Pi

```bash
sudo shutdown -h now
```

### 2. Remove SD card and insert into your computer

### 3. Identify the device

**Linux:**
```bash
lsblk
# Look for your SD card size, e.g., /dev/sdc
```

**macOS:**
```bash
diskutil list
# Look for your SD card size, e.g., /dev/disk4
```

### 4. Create the image

**Linux:**
```bash
sudo dd if=/dev/sdX of=home-screens-v1.0.0.img bs=4M status=progress
```

**macOS:**
```bash
diskutil unmountDisk /dev/diskN
sudo dd if=/dev/rdiskN of=home-screens-v1.0.0.img bs=4m status=progress
```

### 5. Shrink the image

**macOS** (requires [PiShrink-macOS](https://github.com/lisanet/PiShrink-macOS)):
```bash
# Install once:
git clone https://github.com/lisanet/PiShrink-macOS.git
cd PiShrink-macOS && make && sudo make install

# Shrink:
./shrink-image.sh home-screens-v1.0.0.img
```

**Linux** (uses Podman/Docker automatically):
```bash
./shrink-image.sh home-screens-v1.0.0.img
```

### 6. Compress

```bash
# xz compression (smaller, recommended)
xz -9 -T0 home-screens-v1.0.0.img

# or zip (faster, larger)
zip -9 home-screens-v1.0.0.zip home-screens-v1.0.0.img
```

### 7. Upload to GitHub release

```bash
./upload-image.sh v1.0.0 home-screens-v1.0.0.img.xz
```

## Directory Structure

```
image-creation/
├── build-image.sh          # Main build orchestrator
├── shrink-image.sh         # PiShrink wrapper (native macOS / Podman Linux)
├── upload-image.sh         # Upload image to GitHub release
├── README.md               # This file
└── scripts/
    ├── 01-base-setup.sh    # System configuration
    ├── 02-package-cleanup.sh # Remove bloat
    ├── 03-install-deps.sh  # Install dependencies
    ├── 04-install-app.sh   # Install Home Screens
    ├── 05-configure.sh     # OS optimizations
    └── 99-finalize.sh      # Distribution cleanup
```

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `HS_BRANCH` | (latest) | Git tag to download from GitHub |
| `HS_LOCAL` | `false` | Set to `true` to build from local repo |
| `HS_VERSION` | `dev` | Version string for logging |

### Source Selection

By default, the build downloads the latest release tarball from GitHub. This ensures production images don't include development artifacts.

```bash
# Production: build from release tag
sudo HS_BRANCH=v1.0.0 ./build-image.sh --img

# Production: build from latest release (default)
sudo ./build-image.sh --img

# Development: build from local source (use with caution)
sudo HS_LOCAL=true ./build-image.sh
```

When `HS_LOCAL=true`, the build uses the parent directory of `image-creation/` as the source. This runs `npm ci && npm run build` on the Pi and assembles the standalone output.

## What's on the Image

### User Account

- **Username:** `hs`
- **Password:** `screens`
- **SSH:** Enabled with password authentication
- **Sudo:** No password, granted in `/etc/sudoers.d/010_hs-nopasswd`. The service runs updates, WiFi changes and hostname changes through sudo as `hs`, and the updater's preflight refuses to start without it.

### Packages

**Installed:**
- Node.js 22 (Next.js server runtime)
- Chromium (kiosk browser)
- labwc (Wayland compositor)
- wtype, wlr-randr (display utilities)
- Plymouth (boot splash)
- Fonts (Noto Color Emoji, Noto Core)

**Removed in distribution build:**
- Git, build-essential, gcc, make

### Services

- `home-screens.service` — Next.js server (port 3000)
- labwc → Chromium kiosk (auto-launches on TTY1)
- Plymouth boot splash

### Optimizations

- **Journal:** Volatile (RAM), 16MB max
- **Swap:** Disabled (zram enabled, 25% of RAM)
- **tmpfs:** /tmp (256MB), /var/tmp (128MB)
- **Boot:** Quiet, no logo, no cursor, splash screen
- **Display:** Portrait 1080x1920 (90° rotation, configurable via editor)

### First Boot

The image includes a first-boot service that:
- Regenerates SSH host keys (unique per device)
- Regenerates machine-id
- Expands filesystem to fill the SD card

## Supported Platforms

- Raspberry Pi 5 (recommended)
- Raspberry Pi 4 (2GB+ RAM)
- Raspberry Pi Zero 2 W (limited, 512MB RAM)

## Troubleshooting

### Build fails at package installation

```bash
sudo apt-get update
sudo apt-get -f install
```

### Service won't start

```bash
systemctl status home-screens
journalctl -u home-screens -f
```

### Display not showing

```bash
# Check labwc is running
ps aux | grep labwc

# Check kiosk config
cat /opt/home-screens/current/data/kiosk.conf

# Check autologin
cat /etc/systemd/system/getty@tty1.service.d/autologin.conf
```

## References

- [Home Screens install.sh](../scripts/install.sh) — Standard installation script
- [upgrade.sh setup-system](../scripts/upgrade.sh) — System configuration (services, kiosk, Plymouth)
- [PiShrink-macOS](https://github.com/lisanet/PiShrink-macOS) — Native macOS image shrinking (no VM needed)
- [PiShrink](https://github.com/Drewsif/PiShrink) — Original PiShrink (Linux, used via Podman container)
- [Raspberry Pi docs](https://homescreens.dev/docs/raspberry-pi) — Kiosk deployment guide
