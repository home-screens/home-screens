import os from 'os';
import { homeNameOf, type Named } from './home-name';

/** What this Home Screens is called to somebody who may know more than one (`homeNameOf`), on this computer. */
export function hubName(config: Named): string {
  return homeNameOf(config, os.hostname());
}
