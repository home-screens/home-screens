import { describe, it, expect } from 'vitest';
import { dockerTagToSwitchTo } from '../docker-image-tag';

describe('dockerTagToSwitchTo', () => {
  it('is null when the running image tag brings the offered version', () => {
    expect(dockerTagToSwitchTo('1.17.0', '1.17.1')).toBeNull();
    expect(dockerTagToSwitchTo('1.17.0-beta.0', '1.17.0-beta.1')).toBeNull();
    expect(dockerTagToSwitchTo('1.17.0-rc.0', '1.17.0-rc.1')).toBeNull();
  });

  it('names the tag to change to for the next kind of version', () => {
    expect(dockerTagToSwitchTo('1.17.0-beta.0', '1.17.0-rc.1')).toBe('rc');
    expect(dockerTagToSwitchTo('1.17.0-beta.0', '1.17.0')).toBe('latest');
    expect(dockerTagToSwitchTo('1.17.0-rc.1', '1.17.0')).toBe('latest');
  });

  it('names no tag for a test build, which is never published as an image', () => {
    expect(dockerTagToSwitchTo('1.17.0', '1.18.0-dev.20261201')).toBeNull();
  });
});
