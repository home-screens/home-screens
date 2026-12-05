'use client';

import { useState } from 'react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { TODO_LIMITS, type TodoList, type TodoRepeat } from '@/types/todos';
import { getLocalizedDayNames } from '@/lib/meal-constants';
import { confirmsBefore } from '@/lib/todo-actions';
import { DANGER_BUTTON, FIELD_SELECT, GHOST_BUTTON, HELPER_TEXT, SEGMENT_ROW, SHEET_FIELD, SHEET_LABEL, segmentStyle } from './remote-styles';
import BottomSheet from './BottomSheet';
import ColorSwatchRow from './ColorSwatchRow';
import ConfirmSheet from './ConfirmSheet';
import PrimaryButton from './PrimaryButton';
import { shareOrCopyText } from './share-text';
import type { ListPatch, TodoListAction } from '../hooks/useTodoLists';
import { buildDeleteConfirm, sheetQuestion } from '@/lib/delete-confirmations';
import { settingsPlaceText } from '@/lib/settings-route';

interface ListsListSheetProps {
  list: TodoList;
  onSave: (patch: ListPatch) => Promise<unknown>;
  onAction: (action: TodoListAction) => void;
  onDelete: () => Promise<unknown>;
  onClose: () => void;
}

/** The sheet behind the gear: rename, colour, repeat, tidy up, share, delete. */
export default function ListsListSheet({ list, onSave, onAction, onDelete, onClose }: ListsListSheetProps) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const [name, setName] = useState(list.name);
  const [color, setColor] = useState(list.color ?? '');
  const [repeat, setRepeat] = useState<TodoRepeat>(list.repeat);
  const [repeatDay, setRepeatDay] = useState(list.repeatDay ?? 0);
  const [shareState, setShareState] = useState<'idle' | 'copied'>('idle');
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** A tidy-up action waiting on its question. */
  const [confirmAction, setConfirmAction] = useState<TodoListAction | null>(null);
  const [busy, setBusy] = useState(false);

  const days = getLocalizedDayNames(locale);
  const doneCount = list.items.filter((it) => it.completed).length;

  // The same rule as the editor's list window: dropping the done items asks
  // first, unticking does not. With nothing done there is nothing to ask about.
  const runAction = (action: TodoListAction) => {
    if (confirmsBefore(action) && doneCount > 0) setConfirmAction(action);
    else onAction(action);
  };

  const save = async () => {
    const clean = name.trim();
    if (!clean || busy) return;
    setBusy(true);
    const patch: ListPatch = { name: clean, repeat };
    if (color) patch.color = color;
    if (repeat === 'weekly') patch.repeatDay = repeatDay;
    await onSave(patch);
    setBusy(false);
    onClose();
  };

  const share = async () => {
    const open = list.items.filter((it) => !it.completed).map((it) => it.text);
    const body = open.length > 0 ? open.join('\n') : t('lists.share.nothingOpen');
    const outcome = await shareOrCopyText(`${list.name}\n\n${body}`);
    if (outcome !== 'copied') return;
    setShareState('copied');
    setTimeout(() => setShareState('idle'), 2000);
  };

  const repeats: Array<{ id: TodoRepeat; label: string }> = [
    { id: 'never', label: t('lists.listSheet.repeatNever') },
    { id: 'daily', label: t('lists.listSheet.repeatDaily') },
    { id: 'weekly', label: t('lists.listSheet.repeatWeekly') },
  ];

  return (
    <BottomSheet title={list.name} onClose={onClose} testId="todo-list-sheet">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <span style={{ ...SHEET_LABEL, marginTop: 0 }}>{t('lists.listSheet.nameLabel')}</span>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={TODO_LIMITS.maxListNameLength}
          aria-label={t('lists.listSheet.nameLabel')}
          style={SHEET_FIELD}
        />

        <span style={SHEET_LABEL} id="todo-colour-label">{t('lists.listSheet.colourLabel')}</span>
        <ColorSwatchRow value={color} onChange={setColor} labelledBy="todo-colour-label" />

        <span style={SHEET_LABEL} id="todo-repeat-label">{t('lists.listSheet.repeatLabel')}</span>
        <div style={SEGMENT_ROW} role="group" aria-labelledby="todo-repeat-label">
          {repeats.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={repeat === r.id}
              onClick={() => setRepeat(r.id)}
              style={segmentStyle(repeat === r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
        {repeat === 'weekly' && (
          <select
            value={repeatDay}
            onChange={(e) => setRepeatDay(Number(e.target.value))}
            aria-label={t('lists.listSheet.repeatDayLabel')}
            style={{ ...FIELD_SELECT, marginTop: 8 }}
          >
            {days.map((d, i) => (
              <option key={i} value={i}>{d}</option>
            ))}
          </select>
        )}
        <div style={HELPER_TEXT}>{t('lists.listSheet.repeatHelp')}</div>

        <span style={SHEET_LABEL}>{t('lists.listSheet.tidyLabel')}</span>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="press-scale" style={{ ...GHOST_BUTTON, marginTop: 0, flex: 1 }} onClick={() => runAction('uncheck-all')}>
            {t('lists.listSheet.uncheckAll')}
          </button>
          <button type="button" className="press-scale" style={{ ...GHOST_BUTTON, marginTop: 0, flex: 1 }} onClick={() => runAction('clear-completed')}>
            {t('lists.listSheet.removeDone')}
          </button>
          <button
            type="button"
            className="press-scale"
            style={{ ...GHOST_BUTTON, marginTop: 0, flex: 1, color: shareState === 'copied' ? 'var(--hs-success)' : GHOST_BUTTON.color }}
            onClick={() => void share()}
          >
            {shareState === 'copied' ? tCore('status.copied') : t('lists.share.button')}
          </button>
        </div>

        <PrimaryButton type="submit" style={{ marginTop: 18 }} disabled={!name.trim()} busy={busy}>
          {t('lists.listSheet.save')}
        </PrimaryButton>
        <button type="button" className="press-scale" style={DANGER_BUTTON} onClick={() => setConfirmDelete(true)}>
          {t('lists.listSheet.delete')}
        </button>
      </form>

      {confirmAction && (
        <ConfirmSheet
          {...sheetQuestion(buildDeleteConfirm({
            verb: 'remove',
            question: tCore('lists.removeDoneTitle', { count: doneCount, name: list.name }),
            consequence: tCore('lists.removeDoneBody'),
          }, tCore))}
          onConfirm={() => {
            setConfirmAction(null);
            onAction(confirmAction);
          }}
          onCancel={() => setConfirmAction(null)}
        />
      )}

      {confirmDelete && (
        <ConfirmSheet
          {...sheetQuestion(buildDeleteConfirm({ verb: 'delete', name: list.name, consequence: `${t('lists.listSheet.confirmDelete.description')} ${tCore('confirm.backupFirst', { place: settingsPlaceText(tCore, 'data') })}` }, tCore))}
          onConfirm={() => {
            setConfirmDelete(false);
            // Close first: the list is removed from the tab optimistically,
            // so a sheet left open until the request lands would re-key to
            // whichever list is selected next, with a live Delete button.
            onClose();
            void onDelete();
          }}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </BottomSheet>
  );
}
