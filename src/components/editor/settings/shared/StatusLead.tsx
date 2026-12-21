import type { HTMLAttributes, ReactNode } from 'react';
import clsx from 'clsx';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot';

type LeadTone = Exclude<StatusTone, 'danger'>;

const TONES: Record<LeadTone, { box: string; ink: string }> = {
  success: { box: 'border-hs-success/30 bg-hs-success/10', ink: 'text-hs-success' },
  warning: { box: 'border-hs-warning/30 bg-hs-warning/10', ink: 'text-hs-warning-ink' },
  info: { box: 'border-hs-accent/30 bg-hs-accent/10', ink: 'text-hs-accent-hover' },
  neutral: { box: 'border-hs-border-strong bg-hs-card/50', ink: 'text-hs-text-secondary' },
};

/**
 * The box a Settings page opens with when the first thing to say is how
 * something stands: a dot and a few words in the standing's colour, and one
 * plain line under them saying what that means for the family ("Password is
 * on", "Remote access is off").
 */
export default function StatusLead({
  tone,
  title,
  children,
  className,
  ...rest
}: Omit<HTMLAttributes<HTMLDivElement>, 'title'> & { tone: LeadTone; title: ReactNode; children?: ReactNode }) {
  const t = TONES[tone];
  return (
    <div className={clsx('rounded-lg border px-3 py-2.5', t.box, className)} data-lead={tone} {...rest}>
      <div className="flex items-center gap-2">
        <StatusDot tone={tone} />
        <span className={clsx('text-sm font-medium', t.ink)}>{title}</span>
      </div>
      {children && <p className="mt-1 text-xs text-hs-text-muted">{children}</p>}
    </div>
  );
}
