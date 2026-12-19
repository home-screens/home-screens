'use client';

import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Search } from 'lucide-react';

/**
 * The app's sidebar shell: one quiet panel on the left, used by the remote,
 * the editor's module list and the settings pages so every surface shares
 * the same width, border and nav rows.
 */
export function SideNav({ children, testId, className = '' }: {
  children: ReactNode;
  testId?: string;
  className?: string;
}) {
  return (
    <aside
      data-testid={testId}
      className={`flex w-56 shrink-0 flex-col border-r border-hs-border bg-hs-panel ${className}`}
    >
      {children}
    </aside>
  );
}

/**
 * Brand block at the top of a sidebar: the product name over the surface's
 * name. `showProduct` is off where another header already carries the logo,
 * so the name is not said twice.
 */
export function SideNavBrand({ title, action, showProduct = true }: { title: ReactNode; action?: ReactNode; showProduct?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-2 px-5 pb-3 pt-5">
      <div className="min-w-0">
        {showProduct && <p className="text-[13px] font-medium text-hs-text-muted">Home Screens</p>}
        <p className={`truncate text-[17px] font-semibold tracking-[-0.01em] text-hs-text-primary ${showProduct ? 'mt-0.5' : ''}`}>
          {title}
        </p>
      </div>
      {action}
    </div>
  );
}

/** The scrolling nav list under a sidebar brand. */
export function SideNavList({ children, ariaLabel, className = '' }: {
  children: ReactNode;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <nav aria-label={ariaLabel} className={`flex flex-col gap-0.5 overflow-y-auto px-3 pb-4 ${className}`}>
      {children}
    </nav>
  );
}

/** One nav row: icon and label, filled when active. */
export function SideNavItem({ icon: Icon, label, active = false, onClick, badge }: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  onClick?: () => void;
  badge?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`press-scale-sm flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors ${
        active
          ? 'bg-hs-active font-semibold text-hs-text-primary'
          : 'text-hs-text-muted hover:bg-hs-hover hover:text-hs-text-body'
      }`}
    >
      <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge}
    </button>
  );
}

/** The search field shared by the sidebars that filter a list. */
export function SideNavSearch({ value, onChange, placeholder }: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative">
      <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-hs-text-faint" aria-hidden="true" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-md border border-hs-border bg-hs-input py-1.5 pl-8 pr-3 text-[13px] text-hs-text-body placeholder:text-hs-text-faint focus:border-hs-accent focus:outline-none focus:ring-2 focus:ring-hs-accent-ring"
      />
    </div>
  );
}
