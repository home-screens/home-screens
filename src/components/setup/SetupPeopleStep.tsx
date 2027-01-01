'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, X } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { editorFetch } from '@/lib/editor-fetch';
import { FOCUS_RING_CLASS } from '@/components/ui/input-classes';
import { memberInitials, memberInk } from '@/lib/family-avatar';
import { settingsPlaceText } from '@/lib/settings-route';
import { FAMILY_LIMITS, MEMBER_COLORS } from '@/types/family';
import { SETUP_INPUT_CLASS, SetupButton, StepFrame } from './SetupParts';
import type { SetupStepProps } from './setup-context';

interface Person {
  /** The hub's id for somebody saved on an earlier pass; none for a name just typed. */
  id?: string;
  /** Stable while the page is open, for a name with no id yet. */
  key: string;
  name: string;
  color: string;
}

/** The first colour nobody has yet, going round the palette again in a big family. */
function nextColor(people: readonly Person[]): string {
  const used = new Set(people.map((p) => p.color.toLowerCase()));
  return MEMBER_COLORS.find((c) => !used.has(c.toLowerCase())) ?? MEMBER_COLORS[people.length % MEMBER_COLORS.length];
}

/**
 * Who lives here: names only. Colours are handed out in turn and shown as an
 * initial in a dot; icons, groups and birthdays stay in Settings > Family.
 */
export default function SetupPeopleStep({ view: _view, family, questions, busy, error, setError, run, goNext, goBack, skipAll }: SetupStepProps) {
  const t = useTranslate('core');
  const router = useRouter();
  // The list is the saved family, less whoever was taken off here, plus the
  // names typed here. Kept as those two changes and never as a copy, so when
  // the family comes back changed by another device its people are still in it.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const [added, setAdded] = useState<Person[]>([]);
  const people: Person[] = [
    ...family.members.filter((m) => !removed.has(m.id)).map((m) => ({ id: m.id, key: m.id, name: m.name, color: m.color })),
    ...added,
  ];
  const [name, setName] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const counter = useRef(0);
  const full = people.length >= FAMILY_LIMITS.maxMembers;

  const add = () => {
    const typed = name.trim().replace(/\s+/g, ' ');
    if (!typed || full) return;
    setError(null);
    setAdded((list) => [...list, { key: `new-${counter.current++}`, name: typed, color: nextColor(people) }]);
    setName('');
    box.current?.focus();
  };

  const changed = added.length > 0 || family.members.some((m) => removed.has(m.id));

  const save = () => {
    // A name still in the box counts: nobody should lose the last one for not pressing Add.
    const typed = name.trim().replace(/\s+/g, ' ');
    const list = typed && !full ? [...people, { key: 'typed', name: typed, color: nextColor(people) }] : people;
    if (!changed && list === people) return goNext();
    void run(async () => {
      const kept = new Set(list.map((p) => p.id).filter(Boolean));
      const res = await editorFetch('/api/family', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          members: list.map((p) => {
            const before = p.id ? family.members.find((m) => m.id === p.id) : undefined;
            return before ? { ...before } : { name: p.name, color: p.color };
          }),
          revision: family.revision,
          removedIds: family.members.filter((m) => !kept.has(m.id)).map((m) => m.id),
        }),
      });
      if (res.ok) {
        // Saved: the names typed here are the family's now, and come back with it.
        setAdded([]);
        setRemoved(new Set());
        setName('');
      }
      if (res.status === 409) {
        // Somebody else changed the family meanwhile: show theirs and let the answer be given again.
        router.refresh();
        throw new Error('The family list changed');
      }
      if (!res.ok) throw new Error(`Family save failed: ${res.status}`);
    }, goNext);
  };

  return (
    <StepFrame
      question="people"
      questions={questions}
      title={t('setup.people.title')}
      lede={t('setup.people.lede')}
      onSkipAll={skipAll}
      error={error}
      footer={{ onBack: goBack, onSkip: goNext, onNext: save, busy }}
    >
      <form className="flex gap-2.5" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input
          ref={box}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={FAMILY_LIMITS.maxNameLength}
          placeholder={t('setup.people.placeholder')}
          aria-label={t('setup.people.placeholder')}
          autoComplete="off"
          autoCapitalize="words"
          enterKeyHint="done"
          disabled={full}
          className={SETUP_INPUT_CLASS}
        />
        <SetupButton type="submit" disabled={!name.trim() || full} aria-label={t('setup.people.add')} className="flex-none">
          <Plus className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">{t('setup.people.add')}</span>
        </SetupButton>
      </form>
      {full && <p className="mt-2 text-left text-[12.5px] text-hs-text-faint">{t('setup.people.full', { max: FAMILY_LIMITS.maxMembers })}</p>}

      {people.length > 0 && (
        <ul data-testid="setup-people" className="mb-2.5 mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {people.map((person) => (
            <li key={person.key} className="flex items-center gap-3 rounded-[11px] border border-hs-border bg-hs-panel px-2.5 py-[9px] text-left">
              <span
                aria-hidden
                className="flex h-8 w-8 flex-none items-center justify-center rounded-full text-[12.5px] font-bold"
                style={{ backgroundColor: person.color, color: memberInk(person.color) }}
              >
                {memberInitials(person.name)}
              </span>
              <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium text-hs-text-primary">{person.name}</span>
              <button
                type="button"
                onClick={() => {
                  const { id } = person;
                  if (id) setRemoved((ids) => new Set(ids).add(id));
                  else setAdded((list) => list.filter((p) => p.key !== person.key));
                }}
                aria-label={t('setup.people.remove', { name: person.name })}
                className={`flex h-11 w-11 flex-none sm:h-9 sm:w-9 items-center justify-center rounded-[7px] text-hs-text-faint hover:bg-hs-hover hover:text-hs-text-body ${FOCUS_RING_CLASS}`}
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-left text-[12.5px] text-hs-text-faint">
        {people.length > 0 && <b className="mr-1.5 font-medium text-hs-text-muted">{t('setup.people.count', { count: people.length })}</b>}
        {t('setup.people.laterHint', { place: settingsPlaceText(t, 'family') })}
      </p>
    </StepFrame>
  );
}
