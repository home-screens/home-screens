import os from 'os';
import type { ScreenConfiguration } from '@/types/config';
import { hubLabel } from './remote-access-view';

/** What this Home Screens is called to somebody who may know more than one: its main wall's name, or the computer's. */
export function hubName(config: Pick<ScreenConfiguration, 'displays'>): string {
  return hubLabel(config.displays, os.hostname());
}
