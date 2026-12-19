import clsx from 'clsx';

const FILL = {
  /** Something new to pick up: plugin updates. */
  info: 'bg-hs-accent text-white',
  /** Something that wants doing: a Home Screens update. */
  warning: 'bg-hs-warning text-hs-on-warning',
} as const;

/**
 * The small round count beside a button, tab or sidebar row's label: how many
 * things are waiting behind it. Decorative: the control it sits in says the
 * same thing in words through `title` or its accessible name.
 */
export default function CountBadge({
  count,
  tone = 'info',
  className,
}: {
  count: number;
  tone?: keyof typeof FILL;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-testid="count-badge"
      className={clsx(
        'inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold leading-none tabular-nums',
        FILL[tone],
        className,
      )}
    >
      {count}
    </span>
  );
}
