'use client';

import { useId, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { FOCUS_RING_CLASS } from '@/components/ui/input-classes';

/**
 * The parts of a Settings page that are opened a few times a year, folded
 * into one quiet list: each row is a title, a line saying how it is set
 * right now, and the controls inside once it is opened. Used where a page
 * leads with an answer and the settings behind it should not crowd it.
 *
 * The page owns which rows are open, so a search result or a link can open
 * the row its field is in.
 */
export function QuietRows({ children, className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`overflow-hidden rounded-xl border border-hs-border [&>*+*]:border-t [&>*+*]:border-hs-border-subtle${className ? ` ${className}` : ''}`}
      {...rest}
    >
      {children}
    </div>
  );
}

interface QuietRowProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  icon: LucideIcon;
  title: string;
  /** How the part is set right now, in a few words. */
  summary?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  ref?: Ref<HTMLElement>;
}

export function QuietRow({ icon: Icon, title, summary, open, onToggle, children, className, ...rest }: QuietRowProps) {
  const bodyId = useId();
  return (
    <section className={`bg-hs-panel${className ? ` ${className}` : ''}`} {...rest}>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-hs-hover ${FOCUS_RING_CLASS}`}
        >
          <Icon className="h-[18px] w-[18px] shrink-0 text-hs-text-muted" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-normal text-hs-text-body">{title}</span>
            {summary && <span className="block truncate text-xs font-normal text-hs-text-faint">{summary}</span>}
          </span>
          <ChevronRight className={`h-4 w-4 shrink-0 text-hs-text-muted transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
        </button>
      </h2>
      {open && (
        <div id={bodyId} className="border-t border-hs-border-subtle px-4 pb-5 pt-4 sm:pl-[46px]">
          {children}
        </div>
      )}
    </section>
  );
}
