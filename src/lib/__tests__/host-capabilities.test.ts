import { describe, it, expect } from 'vitest';
import { getHostCapabilities, getInstallType } from '../host-capabilities';

describe('host capabilities', () => {
  it('lets an install on its own device do everything', () => {
    expect(getHostCapabilities({})).toEqual({
      install: 'device',
      selfUpdate: true,
      restartApp: true,
      restartDevice: true,
      systemSettings: true,
      hubScreen: true,
      // Only a look at the computer can say yes.
      systemUpdates: false,
    });
  });

  it('leaves the Docker image only the restart of the app itself', () => {
    expect(getHostCapabilities({ HS_INSTALL_TYPE: 'docker' })).toEqual({
      install: 'docker',
      selfUpdate: false,
      restartApp: true,
      restartDevice: false,
      systemSettings: false,
      hubScreen: false,
      systemUpdates: false,
    });
  });

  it('reads an unknown install type as a device, so a typo switches nothing off', () => {
    expect(getInstallType({ HS_INSTALL_TYPE: 'Docker ' })).toBe('device');
  });

  it('keeps the no-screen switch for a device with nothing plugged in', () => {
    expect(getHostCapabilities({ HS_NO_HUB_SCREEN: '1' }).hubScreen).toBe(false);
  });
});

describe('parseHostCapabilities', () => {
  it('reads back what the hub sent', async () => {
    const { parseHostCapabilities, getHostCapabilities } = await import('../host-capabilities');
    const docker = getHostCapabilities({ HS_INSTALL_TYPE: 'docker', HS_NO_HUB_SCREEN: '1' });
    expect(parseHostCapabilities(JSON.stringify(docker))).toEqual(docker);
  });

  it('assumes a device that hides nothing when the header is missing or unreadable', async () => {
    const { parseHostCapabilities, DEVICE_HOST_CAPABILITIES } = await import('../host-capabilities');
    expect(parseHostCapabilities(null)).toEqual(DEVICE_HOST_CAPABILITIES);
    expect(parseHostCapabilities('not json')).toEqual(DEVICE_HOST_CAPABILITIES);
    expect(parseHostCapabilities('"docker"')).toEqual(DEVICE_HOST_CAPABILITIES);
  });
});
