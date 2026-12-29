'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { editorFetch } from '@/lib/editor-fetch';
import { MAX_HUB_NAME_LENGTH } from '@/lib/home-name';
import BottomSheet from './BottomSheet';
import PrimaryButton from './PrimaryButton';
import { SHEET_FIELD } from './remote-styles';
import { showToast } from '../remote-toast';

/**
 * What the hub is called on phones and the website, and the small sheet that
 * changes it. A family with one hub rarely needs it; one with two tells them
 * apart by it. Draws nothing until the hub has said its name.
 */
export default function HubNameRow({ open }: { open: boolean }) {
  const tCore = useTranslate('core');
  const [name, setName] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  const read = useCallback(async () => {
    try {
      const res = await editorFetch('/api/hub-name');
      if (!res.ok) return;
      const said = await res.json();
      if (typeof said.name === 'string') setName(said.name);
    } catch {
      // The row stays away. The rest of the sheet says when the hub cannot be reached.
    }
  }, []);

  useEffect(() => {
    if (open) void read();
    else setEditing(false);
  }, [open, read]);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await editorFetch('/api/hub-name', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: typed }) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const said = await res.json();
      if (typeof said.name === 'string') setName(said.name);
      setEditing(false);
    } catch {
      showToast(tCore('refusals.saveFailed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (name === null) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => { setTyped(name); setEditing(true); }}
        className="flex w-full items-center justify-between gap-3 text-[13px] py-1.5 text-left"
        data-testid="hub-name-row"
      >
        <span className="text-hs-text-muted">{tCore('hubName.label')}</span>
        <span className="flex min-w-0 items-center gap-1 text-hs-text-primary font-medium">
          <span className="truncate">{name}</span>
          <ChevronRight size={14} className="shrink-0 text-hs-text-faint" aria-hidden />
        </span>
      </button>
      {open && editing && (
        <BottomSheet title={tCore('hubName.label')} onClose={() => setEditing(false)} layer="sheetOverSheet" testId="hub-name-sheet" initialFocus="field">
          <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <input
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              maxLength={MAX_HUB_NAME_LENGTH}
              aria-label={tCore('hubName.label')}
              style={SHEET_FIELD}
            />
            <p className="text-[13px] text-hs-text-muted mt-2">{tCore('hubName.help')}</p>
            <PrimaryButton type="submit" style={{ marginTop: 18 }} busy={busy}>{tCore('actions.save')}</PrimaryButton>
          </form>
        </BottomSheet>
      )}
    </>
  );
}
