import { describe, it, expect } from 'vitest';
import {
  validateHardwareStats,
  validateBrowserStats,
  type HardwareStats,
  type BrowserStats,
} from '@/lib/hardware-stats';

describe('validateHardwareStats', () => {
  it('accepts a minimal-but-valid payload', () => {
    const payload: HardwareStats = {
      piModel: 'Raspberry Pi 4 Model B Rev 1.4',
      cpuModel: 'ARMv8 Processor rev 3 (v8l)',
      cpuCores: 4,
      cpuTempC: 52.3,
      load1: 0.12,
      load5: 0.08,
      load15: 0.05,
      throttled: { raw: '0x0', active: false, underVoltage: false, previouslyThrottled: false },
      memoryTotal: 4_000_000_000,
      memoryFree: 2_000_000_000,
      diskTotal: 32_000_000_000,
      diskFree: 20_000_000_000,
      uptimeSeconds: 86_400,
      kioskUpdater: false,
      kioskVersion: null,
      packages: null,
      packagesCheckedAt: null,
      reportedAt: '2026-04-17T12:00:00.000Z',
    };
    expect(validateHardwareStats(payload)).toEqual(payload);
  });

  // The programs the kiosk runs, as the reporter and the hub collector send
  // them. A reporter from before the field sends nothing, which reads as
  // "not reported", never as a rejected payload.
  it('keeps a short map of package versions and drops anything odd in it', () => {
    const base = {
      cpuCores: 4, load1: 0, load5: 0, load15: 0,
      memoryTotal: 1, memoryFree: 1, diskTotal: 1, diskFree: 1,
      reportedAt: '2026-10-10T04:00:00.000Z',
    };
    expect(validateHardwareStats(base)?.packages).toBeNull();
    expect(validateHardwareStats(base)?.packagesCheckedAt).toBeNull();
    const withPackages = validateHardwareStats({
      ...base,
      packages: { chromium: '154.0.8037.92-1~deb13u1', labwc: '0.20.2-1~bpo13+1', 'Not A Name': '1', empty: '', count: 3 },
      packagesCheckedAt: '2026-10-10T04:01:00Z',
    });
    expect(withPackages?.packages).toEqual({ chromium: '154.0.8037.92-1~deb13u1', labwc: '0.20.2-1~bpo13+1' });
    expect(withPackages?.packagesCheckedAt).toBe('2026-10-10T04:01:00Z');
    expect(validateHardwareStats({ ...base, packages: ['chromium'], packagesCheckedAt: 'yesterday' })).toMatchObject({
      packages: null,
      packagesCheckedAt: null,
    });
  });

  // Time on feeds the System Health card. A reporter from before the field
  // sends nothing, which reads as "not reported", never as a rejected payload.
  it('keeps time on, and reads a report without it as not reported', () => {
    const base = {
      cpuCores: 4, load1: 0, load5: 0, load15: 0,
      memoryTotal: 1, memoryFree: 1, diskTotal: 1, diskFree: 1,
      reportedAt: '2026-10-10T04:00:00.000Z',
    };
    expect(validateHardwareStats(base)?.uptimeSeconds).toBeNull();
    expect(validateHardwareStats({ ...base, uptimeSeconds: 1_209_600 })?.uptimeSeconds).toBe(1_209_600);
    expect(validateHardwareStats({ ...base, uptimeSeconds: -5 })?.uptimeSeconds).toBeNull();
    expect(validateHardwareStats({ ...base, uptimeSeconds: 'a while' })?.uptimeSeconds).toBeNull();
  });

  it('returns null when required numeric fields are missing', () => {
    expect(validateHardwareStats({ cpuCores: 'four' })).toBeNull();
    expect(validateHardwareStats(null)).toBeNull();
    expect(validateHardwareStats(undefined)).toBeNull();
  });

  it('allows optional fields to be null (non-Pi Linux or missing sensors)', () => {
    const payload = {
      piModel: null,
      cpuModel: null,
      cpuCores: 8,
      cpuTempC: null,
      load1: 0.5,
      load5: 0.4,
      load15: 0.3,
      throttled: null,
      memoryTotal: 17_000_000_000,
      memoryFree: 3_000_000_000,
      diskTotal: 500_000_000_000,
      diskFree: 100_000_000_000,
      packages: null,
      packagesCheckedAt: null,
      reportedAt: new Date().toISOString(),
    };
    // A reporter predating the self-update fields omits them entirely. That
    // payload must still validate; rejecting it would blank the Stats page
    // for exactly the Pis that need the migration prompt.
    expect(validateHardwareStats(payload)).toEqual({
      ...payload,
      kioskUpdater: false,
      kioskVersion: null,
      packages: null,
      packagesCheckedAt: null,
      uptimeSeconds: null,
    });
  });

  it('accepts the self-update fields from a current reporter', () => {
    const payload = {
      piModel: null, cpuModel: null, cpuCores: 4,
      cpuTempC: null, load1: 0, load5: 0, load15: 0, throttled: null,
      memoryTotal: 0, memoryFree: 0, diskTotal: 0, diskFree: 0,
      kioskUpdater: true,
      kioskVersion: '1.9.0',
      packages: null,
      packagesCheckedAt: null,
      uptimeSeconds: 3600,
      reportedAt: new Date().toISOString(),
    };
    expect(validateHardwareStats(payload)).toEqual(payload);
  });

  it('does not let a junk kioskVersion through as a string', () => {
    const validated = validateHardwareStats({
      piModel: null, cpuModel: null, cpuCores: 4,
      cpuTempC: null, load1: 0, load5: 0, load15: 0, throttled: null,
      memoryTotal: 0, memoryFree: 0, diskTotal: 0, diskFree: 0,
      kioskUpdater: 'yes',
      kioskVersion: { nope: true },
      reportedAt: new Date().toISOString(),
    });
    expect(validated?.kioskVersion).toBeNull();
    // Truthy non-boolean coerces rather than failing the whole payload;
    // one malformed optional field must not cost the hardware snapshot.
    expect(validated?.kioskUpdater).toBe(true);
  });

  it('caps an absurdly long kioskVersion instead of storing it whole', () => {
    const validated = validateHardwareStats({
      piModel: null, cpuModel: null, cpuCores: 4,
      cpuTempC: null, load1: 0, load5: 0, load15: 0, throttled: null,
      memoryTotal: 0, memoryFree: 0, diskTotal: 0, diskFree: 0,
      kioskUpdater: true,
      kioskVersion: 'v'.repeat(500),
      reportedAt: new Date().toISOString(),
    });
    expect(validated?.kioskVersion).toHaveLength(64);
  });

  it('rejects payloads with non-finite numbers (NaN/Infinity from broken sensors)', () => {
    const bad = {
      piModel: null, cpuModel: null, cpuCores: Number.NaN,
      cpuTempC: null, load1: 0, load5: 0, load15: 0, throttled: null,
      memoryTotal: 0, memoryFree: 0, diskTotal: 0, diskFree: 0,
      reportedAt: new Date().toISOString(),
    };
    expect(validateHardwareStats(bad)).toBeNull();
  });

  it('rejects payloads where reportedAt is not an ISO string', () => {
    const bad = {
      piModel: null, cpuModel: null, cpuCores: 4,
      cpuTempC: null, load1: 0, load5: 0, load15: 0, throttled: null,
      memoryTotal: 0, memoryFree: 0, diskTotal: 0, diskFree: 0,
      reportedAt: 12345,
    };
    expect(validateHardwareStats(bad)).toBeNull();
  });
});

describe('validateBrowserStats', () => {
  it('accepts a fully-populated browser payload', () => {
    const payload: BrowserStats = {
      userAgent: 'Mozilla/5.0 ... Chrome/131.0.0.0 Safari/537.36',
      chromiumVersion: '131.0.0.0',
      viewportWidth: 1080,
      viewportHeight: 1920,
      devicePixelRatio: 2,
      hardwareConcurrency: 4,
      deviceMemory: 4,
      webglRenderer: 'Mesa V3D 7.1.7',
      reportedAt: '2026-04-17T12:00:00.000Z',
    };
    expect(validateBrowserStats(payload)).toEqual(payload);
  });

  it('tolerates null for fields the browser may not expose', () => {
    const payload = {
      userAgent: 'Mozilla/5.0',
      chromiumVersion: null,
      viewportWidth: 1920,
      viewportHeight: 1080,
      devicePixelRatio: 1,
      hardwareConcurrency: null,
      deviceMemory: null,
      webglRenderer: null,
      reportedAt: new Date().toISOString(),
    };
    expect(validateBrowserStats(payload)).toEqual(payload);
  });

  it('rejects non-positive viewport dimensions', () => {
    const bad = {
      userAgent: 'x', chromiumVersion: null,
      viewportWidth: 0, viewportHeight: 1080,
      devicePixelRatio: 1, hardwareConcurrency: null,
      deviceMemory: null, webglRenderer: null,
      reportedAt: new Date().toISOString(),
    };
    expect(validateBrowserStats(bad)).toBeNull();
  });

  it('truncates a pathologically long userAgent to 1 KB', () => {
    const hugeUA = 'x'.repeat(5000);
    const validated = validateBrowserStats({
      userAgent: hugeUA, chromiumVersion: null,
      viewportWidth: 100, viewportHeight: 100,
      devicePixelRatio: 1, hardwareConcurrency: null,
      deviceMemory: null, webglRenderer: null,
      reportedAt: new Date().toISOString(),
    });
    expect(validated?.userAgent.length).toBe(1024);
  });
});
