'use client';

import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

/** One row of the settings sheet: an icon, what it is and what it does. A button, or a link when it leads somewhere (`href`); `onClick` then runs as well. */
export default function SheetRow({ label, description, onClick, href, iconBg, iconColor, icon, testId }: {
  label: string;
  description: string;
  onClick?: () => void;
  href?: string;
  iconBg: string;
  iconColor: string;
  icon: ReactNode;
  testId?: string;
}) {
  const className = 'flex items-center gap-3.5 py-3.5 w-full text-left transition-opacity active:opacity-70';
  const content = (
    <>
      <div className={`w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 ${iconBg} ${iconColor}`}>
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-[15px] font-medium text-hs-text-primary">{label}</div>
        <div className="text-xs text-hs-text-faint mt-0.5">{description}</div>
      </div>
      <ChevronRight className="w-4 h-4 text-hs-text-faint shrink-0" strokeWidth={2} aria-hidden="true" />
    </>
  );
  return href
    ? <a href={href} onClick={onClick} data-testid={testId} className={`${className} no-underline`}>{content}</a>
    : <button onClick={onClick} data-testid={testId} className={className}>{content}</button>;
}
