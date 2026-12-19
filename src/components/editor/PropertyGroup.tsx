'use client';

import type { ReactNode } from 'react';

interface PropertyGroupProps {
  title: string;
  children: ReactNode;
  /** Optional content rendered right-aligned on the title row. */
  titleExtra?: ReactNode;
}

/**
 * One section of the property panel. Sections sit on the panel's own surface
 * and are separated by a hairline, so the panel reads as one column instead
 * of a stack of cards. Inside an accordion (a card of its own) the first
 * hairline is dropped.
 */
export default function PropertyGroup({
  title,
  children,
  titleExtra,
}: PropertyGroupProps) {
  return (
    <section className="border-t border-hs-border-subtle pt-3 mb-3 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h4 className="text-[13px] font-semibold text-hs-group-title">
          {title}
        </h4>
        {titleExtra}
      </div>
      <div>{children}</div>
    </section>
  );
}
