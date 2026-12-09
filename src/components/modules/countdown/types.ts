import type { CountdownConfig, CountdownEvent } from '@/types/config';
import type { DayArtFields } from '@/components/modules/shared/DayArtLayer';

export interface TimeRemaining {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  past: boolean;
  totalMs: number;
}

export interface ProcessedEvent extends CountdownEvent {
  time: TimeRemaining;
  stayingForToday: boolean;
}

export interface CountdownViewProps {
  events: ProcessedEvent[];
  config: CountdownConfig;
  scale: number;
  basePx: number;
  /** The card's own font size (Style > Text size), which the views' em gaps are set in. */
  textPx: number;
  /** The next event's picture, for a view that paints it behind that event's own rows rather than the card. */
  art?: DayArtFields;
}
