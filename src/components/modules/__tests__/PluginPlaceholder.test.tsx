// @vitest-environment jsdom

/**
 * What an empty plugin card says: turned off, installed but not starting,
 * waiting for a restore to bring it back (named or not).
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

vi.mock('@/i18n', () => ({
  useTranslate: () => (key: string, vars?: Record<string, string>) => (vars?.name ? `${key}:${vars.name}` : key),
}));

import PluginPlaceholder from '../PluginPlaceholder';
import { usePluginStore } from '@/stores/plugin-store';

const TYPE = 'plugin:tp-lan';

function text(): string {
  const { container } = render(<PluginPlaceholder moduleType={TYPE} />);
  return container.textContent ?? '';
}

describe('PluginPlaceholder', () => {
  beforeEach(() => {
    usePluginStore.setState({ errors: new Map(), awaitingPlugins: new Map(), switchedOffPlugins: new Set() });
  });
  afterEach(cleanup);

  it('asks for the plugin again when nothing is known about it', () => {
    expect(text()).toBe('common.pluginNeeded');
  });

  it('says the plugin is not working when it is installed but would not start', () => {
    usePluginStore.setState({ errors: new Map([['tp-lan', { message: 'Bundle execution failed: boom', phase: 'load', moduleType: TYPE }]]) });
    expect(text()).toBe('common.pluginNotWorking');
  });

  it('is not moved by a note that names no cards, or by another plugin that would not start', () => {
    usePluginStore.setState({
      errors: new Map([
        ['tp-lan', { message: 'Dev version is not responding', phase: 'load' }],
        ['other', { message: 'Bundle execution failed: boom', phase: 'load', moduleType: 'plugin:other' }],
      ]),
    });
    expect(text()).toBe('common.pluginNeeded');
  });

  it('says it is turned off before anything else', () => {
    usePluginStore.setState({
      switchedOffPlugins: new Set([TYPE]),
      errors: new Map([['tp-lan', { message: 'x', phase: 'load', moduleType: TYPE }]]),
    });
    expect(text()).toBe('common.pluginSwitchedOff');
  });

  it('names a plugin a restore is waiting for', () => {
    usePluginStore.setState({ awaitingPlugins: new Map([[TYPE, 'Test LAN']]) });
    expect(text()).toBe('common.pluginNeededNamed:Test LAN');
  });
});
