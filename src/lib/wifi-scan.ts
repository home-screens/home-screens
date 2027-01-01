/**
 * Looking for Wi-Fi networks from the hub's own computer, for the editor's
 * Network page and the wall's own Wi-Fi setup.
 */
import { nmcli, nmcliSudo, listWifiProfiles } from './network-commands';
import { parseTerseFields } from './network-parse';
import type { WifiNetwork } from './network-types';

const lastScan = new Map<string, { time: number; results: WifiNetwork[] }>();
const SCAN_COOLDOWN_MS = 15_000;

/**
 * The networks `iface` can see, strongest of each name. Asked again within
 * the cooldown, it answers what it found the last time.
 */
export async function scanWifi(iface: string): Promise<WifiNetwork[]> {
  // Rate limit: return cached results if within cooldown window
  const cached = lastScan.get(iface);
  if (cached && Date.now() - cached.time < SCAN_COOLDOWN_MS) {
    return cached.results;
  }

  // Trigger a fresh scan, wait for the driver to complete it, then list results.
  // The brcmfmac driver on Pi 5 needs ~4-5s after a rescan trigger before
  // results appear in `wifi list`. Using `--rescan yes` alone is insufficient
  // as it doesn't wait long enough for the hardware scan to complete.
  let scanOutput: string;
  let savedSsids: Set<string>;

  try {
    // Trigger rescan (requires sudo for polkit authorization)
    await nmcliSudo(['device', 'wifi', 'rescan', 'ifname', iface]).catch(() => {
      // Rescan may fail if one is already in progress: that's fine
    });

    // Wait for hardware scan to complete
    await new Promise((resolve) => setTimeout(resolve, 4000));

    // List results + saved profiles in parallel. The saved badge matches on
    // each profile's real SSID, not its name, so a pinned "HomeNet (wlan1)"
    // profile still marks HomeNet as saved.
    let profiles;
    [scanOutput, profiles] = await Promise.all([
      nmcli([
        '--get-values', 'SSID,BSSID,SIGNAL,SECURITY,FREQ,IN-USE',
        'device', 'wifi', 'list', 'ifname', iface,
      ]),
      listWifiProfiles(),
    ]);
    savedSsids = new Set(profiles.map((p) => p.ssid));
  } catch {
    // No nmcli, or no such adapter: an empty list, so the page says no
    // networks were found instead of showing an error
    return [];
  }

  // Parse scan results
  // nmcli output: SSID:BSSID:SIGNAL:SECURITY:FREQ:IN-USE
  // Fields: SSID, BSSID (with escaped colons), SIGNAL (0-100), SECURITY, FREQ, IN-USE (* = connected)
  const bySSID = new Map<string, WifiNetwork>();

  for (const line of scanOutput.split('\n')) {
    if (!line.trim()) continue;

    const fields = parseTerseFields(line);
    if (fields.length < 6) continue;

    const [ssid, bssid, signalStr, security, freqStr, inUseMarker] = fields;

    // Skip hidden networks (empty SSID)
    if (!ssid) continue;

    const signal = parseInt(signalStr, 10) || 0;
    const frequency = parseInt(freqStr.replace(/[^\d]/g, ''), 10) || 0;
    const inUse = inUseMarker === '*';
    const securityNormalized = security.trim() || 'Open';

    const network: WifiNetwork = {
      ssid,
      bssid,
      signal,
      frequency,
      security: securityNormalized,
      inUse,
      saved: savedSsids.has(ssid),
    };

    // Deduplicate by SSID: keep the strongest signal
    const existing = bySSID.get(ssid);
    if (!existing || signal > existing.signal) {
      bySSID.set(ssid, network);
    } else if (inUse && !existing.inUse) {
      // Always prefer the in-use entry so inUse flag is accurate
      bySSID.set(ssid, network);
    }
  }

  const results = Array.from(bySSID.values());

  // Cache results for rate limiting
  lastScan.set(iface, { time: Date.now(), results });

  return results;
}
