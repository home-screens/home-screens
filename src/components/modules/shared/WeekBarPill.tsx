import type { ReactNode } from 'react';

/**
 * A multi-day event's bar in a calendar's day grid: one line, its title once.
 * A side that carries on past the row is cut to a point (or notched, where it
 * comes in), so a bar that stops at Saturday reads as going on. Both calendar
 * modules draw theirs through this; colours, sizes and what leads the title
 * are the caller's.
 */
export function WeekBarPill({ eventId, title, before = false, after = false, height, inset = 0, padding, radius, background, color, opacity, fontSize, fontWeight, lead, className, style }: {
  eventId: string;
  title: string;
  before?: boolean;
  after?: boolean;
  /** Any CSS length; the point's depth follows it. */
  height: string;
  /** Space kept from the cell's edge on a side that starts or ends here, px. */
  inset?: number;
  padding: number;
  radius: number;
  background: string;
  color: string;
  opacity?: number | string;
  fontSize: number | string;
  fontWeight: number;
  /** Before the title: a dot, a name tag, an icon, the start time. */
  lead?: ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const tip = `calc(${height} * 0.32)`;
  const left = before ? `0 100%, ${tip} 50%, 0 0` : '0 100%, 0 0';
  const right = after ? `calc(100% - ${tip}) 0, 100% 50%, calc(100% - ${tip}) 100%` : '100% 0, 100% 100%';
  return (
    <div
      data-event-id={eventId}
      data-week-bar={`${before ? 'on' : 'start'}-${after ? 'on' : 'end'}`}
      className={className}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        boxSizing: 'border-box',
        minWidth: 0,
        height,
        marginLeft: before ? 0 : inset,
        marginRight: after ? 0 : inset,
        paddingLeft: before ? `calc(${tip} + ${padding}px)` : padding,
        paddingRight: after ? `calc(${tip} + ${padding}px)` : padding,
        borderRadius: `${before ? 0 : radius}px ${after ? 0 : radius}px ${after ? 0 : radius}px ${before ? 0 : radius}px`,
        clipPath: before || after ? `polygon(${left}, ${right})` : undefined,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        background,
        color,
        opacity,
        ...style,
      }}
    >
      {lead}
      <span style={{ flex: '1 1 0', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', fontSize, fontWeight }}>{title}</span>
    </div>
  );
}
