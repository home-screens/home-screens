'use client';

import { createContext, useContext } from 'react';

/**
 * Whether this wall may add, change and remove calendar events
 * (`settings.calendarWallEntry`, which a display's own switch overrides).
 * ScreenRotator provides it for a real display and never for its preview;
 * the editor canvas provides nothing, so modules there never offer adding.
 * The household's "adding events" switch and which calendars take events
 * come from the hub (`/api/calendar/entry`) on top of this.
 */
const WallCalendarEntryContext = createContext<boolean>(false);

export const WallCalendarEntryProvider = WallCalendarEntryContext.Provider;

export function useWallCalendarEntry(): boolean {
  return useContext(WallCalendarEntryContext);
}

/**
 * Whether an event's sheet here may offer Hide. True on a real display and
 * nowhere else: hiding changes what every screen and the phone show, which a
 * preview window or the editor canvas must never do by a stray click. It
 * does not follow the adding switches, because hiding writes to no calendar.
 */
const WallHideEventsContext = createContext<boolean>(false);

export const WallHideEventsProvider = WallHideEventsContext.Provider;

export function useWallHideEvents(): boolean {
  return useContext(WallHideEventsContext);
}
