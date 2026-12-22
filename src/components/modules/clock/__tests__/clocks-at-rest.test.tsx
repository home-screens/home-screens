// @vitest-environment jsdom

import type { ComponentType } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import enUSModules from '@/translations/en-US/modules.json';
import type { ClockConfig } from '@/types/config';
import { getModuleDefinition } from '@/lib/module-registry';
import ClockArcView from '../ClockArcView';
import ClockProgressView from '../ClockProgressView';
import ClockRadialView from '../ClockRadialView';
import type { ClockViewProps } from '../types';

/**
 * A clock is on the wall all day. A ring that glides to its new place every
 * second, or a sun that breathes, never lets the screen rest: the browser
 * redraws it on every frame, and on a small computer that is most of its day.
 */
function draw(View: ComponentType<ClockViewProps>, seconds: number): HTMLElement {
  const at = new Date(2026, 9, 3, 10, 30, seconds);
  return render(
    <I18nProvider locale="en-US" blob={{ modules: enUSModules }}>
      <View
        config={{ ...(getModuleDefinition('clock')!.defaultConfig as unknown as ClockConfig), showSeconds: true }}
        format24h instant={at} now={at} time={{ hours: 10, minutes: 30, seconds }}
        scaledFontSize={40} autoFontSize={40} fitToBox containerRef={() => {}} boxWidth={600} boxHeight={600}
      />
    </I18nProvider>,
  ).container;
}
const rings = (el: HTMLElement) => [...el.querySelectorAll<SVGCircleElement>('circle[stroke-dashoffset]')];

afterEach(cleanup);

describe('clocks between two seconds', () => {
  it('the progress ring does not move with the seconds, and the time under it does', () => {
    const [one, two] = [draw(ClockProgressView, 1), draw(ClockProgressView, 2)];
    expect(rings(one)[0].getAttribute('stroke-dashoffset')).toBe(rings(two)[0].getAttribute('stroke-dashoffset'));
    expect(rings(one)[0].style.transition).toBe('');
    expect(two.textContent).toContain('10:30:02');
  });

  it('the seconds ring steps, and the hour and minute rings still glide', () => {
    const [hours, minutes, seconds] = rings(draw(ClockRadialView, 1));
    expect(hours.style.transition).toContain('stroke-dashoffset');
    expect(minutes.style.transition).toContain('stroke-dashoffset');
    expect(seconds.style.transition).toBe('');
  });

  it('the sun on the arc holds still', () => {
    expect(draw(ClockArcView, 1).querySelector('animate')).toBeNull();
  });
});
