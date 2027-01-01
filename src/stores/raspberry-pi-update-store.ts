import { create } from 'zustand';

/**
 * Whether the Raspberry Pi this wall is plugged into is being updated, as the
 * last answered heartbeat said. A beat that goes unanswered changes nothing:
 * the hub is then on its way down for the restart, which is when the words
 * matter most.
 */
export const useRaspberryPiUpdateStore = create<{ updating: boolean }>(() => ({ updating: false }));
