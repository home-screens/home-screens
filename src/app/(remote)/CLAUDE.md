# Phone surfaces (`/remote`, `/chores`)

Detail for work on the phone pages; the root `CLAUDE.md` has the project-wide rules.

## Building blocks

Phone pieces live in `src/app/(remote)/remote/components/` unless a path says otherwise:
- Overlays: every sheet through `SheetFrame` (`BottomSheet`, `TallSheet`, `ConfirmSheet` with its `tone`), full-screen forms through `FormOverlay`, stacked by name from `REMOTE_LAYERS` (`remote-layers.ts`), never a number.
- Actions: `PrimaryButton` for every save, add or send (amber with dark ink), `SaveDeleteFooter` under a form, `DANGER_BUTTON` for a delete, `SquareAddButton` for the amber + at the end of an add box, `IconButton`, `ChipButton`, `PhoneSwitch`, `PersonChip`, `ColorSwatchRow` for a list's colour dots, `PhoneIconPicker` (`src/components/custom-icons/`).
- Pages: `TabHeader` (with `GearButton`), `SegmentedTabs`, `MemberPills` for the row of people a page is about, `EmptyState`, `LoadFailed` (`RetryButton.tsx`), `TickRow`, `PhoneSpinner`, `showToast` (`src/app/(remote)/remote/remote-toast.ts`).
- Tabs: `REMOTE_TABS` (`remote-tabs.ts`) is the one list. Under 1024px `BottomTabBar` draws the five marked `onBar` and More, which opens the rest and Settings as tiles (`MoreSheet`); `SideTabBar` lists all nine from there up. Today is the first tab and the bare address (`FIRST_TAB`); the server draws the tab an address asks for (`tabForAddress`). The Today page reads one answer, `GET /api/today` (`src/lib/day-overview.ts`). Anything pinned to the page (an add bar, a floating button, the toast) takes its `bottom` from `aboveTabBar()` and its `left` from `SIDE_TABS_WIDTH` (`remote-tab-layout.ts`), never a hand-written 64px, so it sits right in both layouts.
- Colours from `remote-styles.ts` or `var(--hs-*)`: `REMOTE_ACCENT` is the amber fill, `REMOTE_ACCENT_INK` amber as words or a thin line, `REMOTE_ON_ACCENT` ink on amber, `selectedPillStyle` / `toggleChipStyle` for a chosen chip.
