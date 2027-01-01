'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { Server, Sun } from 'lucide-react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import type { DayOverview, OverviewDay, OverviewEvent } from '@/lib/day-overview-client';
import { dueWhen, isOver, longDay } from '@/lib/day-overview-words';
import { editorFetch } from '@/lib/editor-fetch';
import { refusalText } from '@/lib/hub-request';
import { addIsoDays } from '@/lib/iso-date';
import { formatTimeOfDay } from '@/lib/timezone';
import { sendTodoWrite, updateItemRequest } from '@/lib/todo-client';
import { useHouseholdClockFormat, useHouseholdTimezone, useHouseholdToday } from '../household-clock';
import { useDayOverview } from '../hooks/useDayOverview';
import { showToast } from '../remote-toast';
import EmptyState from './EmptyState';
import PhoneSpinner from './PhoneSpinner';
import { LoadFailed } from './RetryButton';
import SegmentedTabs from './SegmentedTabs';
import TabHeader, { HEADER_BUTTON } from './TabHeader';
import TickRow, { TICK_DONE_OPACITY } from './TickRow';

const BOX: CSSProperties = {
  background: 'var(--hs-bg-card)',
  border: '1px solid var(--hs-border-strong)',
  borderRadius: 14,
  overflow: 'hidden',
};
const RULE = '1px solid var(--hs-border-strong)';
const QUIET: CSSProperties = { margin: 0, padding: '15px 14px', fontSize: 15, lineHeight: 1.35, color: 'var(--hs-text-muted)' };
const SMALL: CSSProperties = { display: 'block', fontSize: 13, lineHeight: 1.3, color: 'var(--hs-text-muted)', overflowWrap: 'anywhere' };
/** A link in a line of words: the part's "Open calendar", and "Plan one". */
const LINK: CSSProperties = { border: 'none', background: 'none', padding: 0, color: 'var(--hs-accent)', fontFamily: 'inherit', cursor: 'pointer' };

/**
 * The Today page, the remote's first tab: the whole day in one look. What is
 * on the calendars, dinner, the chores still to do and the to-dos that are
 * due, each with a way into its own tab. The switch at the top shows tomorrow
 * the same way, for the evening before.
 *
 * It reads; the other tabs change things. The one thing done here is ticking a
 * due to-do off. A part the household does not use is left out, and a
 * calendar that could not be read is named, so "nothing on" is never said
 * about a calendar nobody could see.
 */
export default function TodayTab({ onOpenTab, firstDay = 'today' }: { onOpenTab: (tab: string) => void; firstDay?: OverviewDay }) {
  const t = useTranslate('remote');
  const locale = useFormattingLocale();
  const today = useHouseholdToday();
  const timezone = useHouseholdTimezone();
  const timeFormat = useHouseholdClockFormat();
  const clock = (at: number) => formatTimeOfDay(new Date(at), { timeFormat, locale, timezone });
  const [day, setDay] = useState<OverviewDay>(firstDay);
  const { data, failed, reload } = useDayOverview(day);
  const date = data?.date ?? addIsoDays(today, day === 'tomorrow' ? 1 : 0);
  const missing = new Set(data?.missing ?? []);
  const empty = data && !data.calendar && !data.dinner && !data.chores && data.due.items.length === 0 && missing.size === 0;

  return (
    <div data-testid="today-tab">
      <TabHeader
        eyebrow={longDay(date, locale)}
        title={day === 'tomorrow' ? t('today.tomorrow') : t('today.title')}
        actions={(
          <button type="button" className="press-btn" style={HEADER_BUTTON} aria-label={t('today.control')} data-testid="today-control" onClick={() => onOpenTab('control')}>
            <Server size={22} strokeWidth={1.8} aria-hidden="true" />
          </button>
        )}
      />
      <SegmentedTabs
        ariaLabel={t('today.whichDay')}
        value={day}
        onChange={setDay}
        tabs={[
          { id: 'today', label: t('today.title'), testId: 'today-day-today' },
          { id: 'tomorrow', label: t('today.tomorrow'), testId: 'today-day-tomorrow' },
        ]}
        style={{ border: '1px solid var(--hs-border)', borderRadius: 12, padding: 4 }}
      />

      {failed ? (
        <LoadFailed testId="today-failed" message={t('today.loadFailed')} onRetry={reload} style={{ marginTop: 18 }} />
      ) : !data ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '56px 0' }}><PhoneSpinner size={26} /></div>
      ) : empty ? (
        <EmptyState icon={Sun} testId="today-empty" title={t('today.emptyTitle')} body={t('today.emptyBody')} />
      ) : (
        <>
          {data.calendar && (
            <Part name={t('today.calendar')} link={t('today.openCalendar')} onOpen={() => onOpenTab('calendar')} testId="today-calendar">
              <CalendarPart calendar={data.calendar} day={day} now={data.at} />
            </Part>
          )}
          {(data.dinner || missing.has('dinner')) && (
            <Part name={t('today.dinner')} link={t('today.openMeals')} onOpen={() => onOpenTab('meals')} testId="today-dinner">
              {!data.dinner ? <p style={QUIET}>{t('today.partUnread')}</p> : data.dinner.meal ? (
                <div style={{ display: 'grid', gridTemplateColumns: '50px minmax(0, 1fr)', gap: 13, alignItems: 'center', padding: '12px 14px' }}>
                  <span aria-hidden="true" style={{ width: 50, height: 50, borderRadius: 11, display: 'grid', placeItems: 'center', fontSize: 27, background: 'var(--hs-meal-soft)' }}>
                    {data.dinner.meal.emoji || '🍽️'}
                  </span>
                  <div style={{ fontSize: 15, color: 'var(--hs-text-primary)', overflowWrap: 'anywhere' }}>
                    {data.dinner.meal.name}
                    {data.dinner.meal.startCookingAt != null && (
                      <span style={SMALL}>{t('today.startCooking', { time: clock(data.dinner.meal.startCookingAt) })}</span>
                    )}
                  </div>
                </div>
              ) : (
                <p style={QUIET}>
                  {t('today.noDinner')}{' '}
                  <button type="button" style={{ ...LINK, fontSize: 'inherit', fontWeight: 600 }} data-testid="today-plan-dinner" onClick={() => onOpenTab('meals')}>{t('today.planOne')}</button>
                </p>
              )}
            </Part>
          )}
          {day === 'today' && (data.chores || missing.has('chores')) && (
            <Part name={t('today.chores')} link={t('today.openChores')} onOpen={() => onOpenTab('chores')} testId="today-chores">
              {!data.chores ? <p style={QUIET}>{t('today.partUnread')}</p>
                : data.chores.every((person) => person.done >= person.owed) ? <p style={QUIET}>{t('today.everybodyDone')} 🎉</p>
                  : data.chores.map((person, i) => (
                    <div key={person.id} style={{ display: 'grid', gridTemplateColumns: '26px minmax(62px, auto) minmax(40px, 1fr) auto', gap: 10, alignItems: 'center', minHeight: 48, padding: '0 14px', borderTop: i ? RULE : undefined }}>
                      <span aria-hidden="true" style={{ fontSize: 19 }}>{person.emoji || '🙂'}</span>
                      <span style={{ fontSize: 15, color: 'var(--hs-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 120 }}>{person.name}</span>
                      <span aria-hidden="true" style={{ height: 6, borderRadius: 3, background: 'var(--hs-border-strong)', overflow: 'hidden' }}>
                        <span style={{ display: 'block', height: '100%', borderRadius: 3, width: `${(person.done / person.owed) * 100}%`, background: person.color }} />
                      </span>
                      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--hs-text-muted)', minWidth: 50, textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {person.done >= person.owed ? t('today.allDone') : t('today.choresLeft', { count: person.owed - person.done })}
                      </span>
                    </div>
                  ))}
            </Part>
          )}
          {(data.due.items.length > 0 || missing.has('due')) && (
            <Part name={t('today.due')} link={t('today.openLists')} onOpen={() => onOpenTab('lists')} testId="today-due">
              {missing.has('due') ? <p style={QUIET}>{t('today.partUnread')}</p> : (
                <DuePart key={data.at} due={data.due} today={today} onChanged={reload} />
              )}
            </Part>
          )}
        </>
      )}
    </div>
  );

}

/** One part of the day: its name, the way into its tab, and its box. */
function Part({ name, link, onOpen, testId, children }: { name: string; link: string; onOpen: () => void; testId: string; children: ReactNode }) {
  return (
    <section data-testid={testId}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, margin: '8px 2px 0', minHeight: 44 }}>
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: 'var(--hs-text-primary)' }}>{name}</h3>
        {/* 44px tall for a finger, though the words are small. */}
        <button type="button" className="press-btn" onClick={onOpen} style={{ ...LINK, fontSize: 13, fontWeight: 600, minHeight: 44, paddingLeft: 12 }}>{link}</button>
      </div>
      <div style={BOX}>{children}</div>
    </section>
  );
}

function CalendarPart({ calendar, day, now }: { calendar: NonNullable<DayOverview['calendar']>; day: OverviewDay; now: number }) {
  const t = useTranslate('remote');
  const locale = useFormattingLocale();
  const timezone = useHouseholdTimezone();
  const timeFormat = useHouseholdClockFormat();
  const clock = (at: number) => formatTimeOfDay(new Date(at), { timeFormat, locale, timezone });
  const under = (event: OverviewEvent, over: boolean) => {
    if (over) return t('today.over');
    if (event.kind === 'birthday' && event.age != null) return t('calendarTab.birthdayWithAge', { age: event.age });
    return event.place;
  };
  return (
    <>
      {calendar.events.map((event, i) => {
        const over = day === 'today' && isOver(event, now);
        const small = under(event, over);
        return (
          <div key={`${event.id}-${event.start}`} data-testid="today-event" data-over={over || undefined} style={{ display: 'grid', gridTemplateColumns: '66px 4px minmax(0, 1fr)', gap: 11, alignItems: 'center', minHeight: 50, padding: '8px 14px', borderTop: i ? RULE : undefined, opacity: over ? 0.5 : 1 }}>
            <span style={{ fontSize: 13, color: 'var(--hs-text-muted)', textAlign: 'right' }}>{event.allDay ? t('calendarTab.allDay') : clock(event.start)}</span>
            <span aria-hidden="true" style={{ width: 4, height: 30, borderRadius: 2, background: event.color ?? 'var(--hs-border-strong)' }} />
            <div style={{ fontSize: 15, color: 'var(--hs-text-primary)', overflowWrap: 'anywhere' }}>
              {event.title}{event.person ? `, ${event.person}` : ''}
              {small && <span style={SMALL}>{small}</span>}
            </div>
          </div>
        );
      })}
      {calendar.events.length === 0 && (
        <p style={QUIET}>
          {calendar.unread ? t('today.calendarUnread')
            : calendar.out.length > 0 ? t('today.nothingRead')
              : day === 'tomorrow' ? t('today.nothingTomorrow') : t('today.nothingToday')}
        </p>
      )}
      {!calendar.unread && calendar.out.map((source, i) => (
        <p key={`${source.name}-${i}`} role="status" data-testid="today-calendar-out" style={{ margin: 0, padding: '12px 14px', fontSize: 14, lineHeight: 1.35, color: 'var(--hs-warning-ink)', borderTop: RULE }}>
          {source.name ? t('today.couldNotRead', { name: source.name }) : t('today.couldNotReadOne')}
          {source.lastReadAt != null && ` ${t('today.lastReadAt', { time: clock(source.lastReadAt) })}`}
        </p>
      ))}
    </>
  );
}

/**
 * The to-dos that are due, each ticked off right here. A ticked one stays,
 * faded, until the page is read again, so a slip of the finger can be undone.
 */
function DuePart({ due, today, onChanged }: { due: DayOverview['due']; today: string; onChanged: () => void }) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const mark = (set: ReadonlySet<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id); else next.delete(id);
    return next;
  };
  const toggle = async (item: DayOverview['due']['items'][number]) => {
    if (pending.has(item.id)) return;
    const done = !ticked.has(item.id);
    setTicked((current) => mark(current, item.id, done));
    setPending((current) => mark(current, item.id, true));
    try {
      await sendTodoWrite(editorFetch, updateItemRequest(item.listId, item.id, { completed: done }), tCore('refusals.saveFailed'));
    } catch (error) {
      setTicked((current) => mark(current, item.id, !done));
      showToast(refusalText(error, tCore, 'refusals.saveFailed', 'refusals.hubUnreachable'), 'error');
      // It may be gone from the list, or done on another phone: show what is true.
      onChanged();
    } finally {
      setPending((current) => mark(current, item.id, false));
    }
  };
  return (
    <>
      {due.items.map((item, i) => {
        const done = ticked.has(item.id);
        return (
          <div key={item.id} style={{ padding: '3px 14px', borderTop: i ? RULE : undefined, opacity: done ? TICK_DONE_OPACITY : 1 }}>
            <TickRow
              framed={false}
              testId="today-due-item"
              label={item.text}
              ariaLabel={item.text}
              checked={done}
              pending={pending.has(item.id)}
              onToggle={() => void toggle(item)}
              style={{ gap: 12, minHeight: 44 }}
            />
            <span style={{ ...SMALL, margin: '-6px 0 6px 36px', ...(item.late && !done ? { color: 'var(--hs-warning-ink)' } : {}) }}>
              {item.listName}{' · '}{dueWhen(item.dueDate, today, locale, t)}
            </span>
          </div>
        );
      })}
      {due.more > 0 && <p style={{ ...QUIET, borderTop: RULE, fontSize: 14 }}>{t('today.andMore', { count: due.more })}</p>}
    </>
  );
}
