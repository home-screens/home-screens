import { describe, it, expect } from 'vitest';
import { TEMPLATE_CATALOG } from '@/lib/templates';
import { templateKeyNeeds } from '@/lib/template-needs';

const byId = (id: string) => TEMPLATE_CATALOG.find((template) => template.id === id)!;

describe('templateKeyNeeds', () => {
  it('names the cards that need a key while none is saved', () => {
    expect(templateKeyNeeds(byId('morning-dashboard'), {})).toEqual([{ module: 'traffic', textKey: 'templatePicker.needs.traffic' }]);
    expect(templateKeyNeeds(byId('productivity'), {})).toEqual([{ module: 'todoist', textKey: 'templatePicker.needs.todoist' }]);
  });

  it('is satisfied by either traffic key, and by the Todoist one', () => {
    expect(templateKeyNeeds(byId('morning-dashboard'), { tomtom_key: true })).toEqual([]);
    expect(templateKeyNeeds(byId('morning-dashboard'), { google_maps_key: true })).toEqual([]);
    expect(templateKeyNeeds(byId('productivity'), { todoist_token: true })).toEqual([]);
  });

  it('asks nothing of a template whose cards work as they come', () => {
    expect(templateKeyNeeds(byId('family-dashboard'), {})).toEqual([]);
  });
});
