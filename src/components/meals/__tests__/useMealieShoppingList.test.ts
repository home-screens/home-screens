// @vitest-environment jsdom

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useMealieShoppingList } from '../useMealieShoppingList';
import { loadMealieShopping, tickMealieShoppingItem } from '@/lib/meal-client';
import { HubUnreachableError } from '@/lib/hub-request';
import type { MealieShoppingAnswer } from '@/lib/mealie-shopping';
import type { ShoppingItem } from '@/lib/shopping-list';
import { DOUBLE_TAP_MS } from '@/lib/sheet-tap-guard';

const item = (id: string, text: string, checked = false): ShoppingItem => ({ id, text, name: text, checked, recipes: [] });

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;

type HubList = { id: string; name: string; items: ShoppingItem[] };

/** A hub whose lists, family pick and write answers the test controls. */
function hub(lists: HubList[]) {
  const state = { lists: lists.map((l) => ({ ...l, items: l.items.map((i) => ({ ...i })) })), chosen: lists[0]?.id, down: false };
  const ticks: { id: string; checked: boolean; settle: (res: Response) => void }[] = [];
  const reads: string[] = [];
  const wire = (listId?: string): MealieShoppingAnswer => {
    const shown = state.lists.find((l) => l.id === listId) ?? state.lists.find((l) => l.id === state.chosen) ?? state.lists[0];
    return {
      status: 'ok',
      lists: state.lists.map((l) => ({ id: l.id, name: l.name, left: l.items.filter((i) => !i.checked).length })),
      list: shown ? { id: shown.id, name: shown.name, groups: [{ label: null, items: shown.items.map((i) => ({ ...i })) }] } : null,
      fetchedAt: 1,
      baseUrl: 'http://mealie.local',
    };
  };
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    // What `editorFetch` throws for a hub it cannot reach.
    if (state.down) throw new HubUnreachableError();
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(init.body as string) : null;
    if (method === 'PATCH') {
      const id = url.split('/').pop()!;
      return new Promise<Response>((settle) => ticks.push({ id, checked: body.checked, settle }));
    }
    if (method === 'PUT') {
      state.chosen = body.list;
      return json(wire(body.list));
    }
    if (method === 'POST') {
      const list = state.lists.find((l) => l.id === body.list)!;
      const made = item(`new-${list.items.length}`, body.text);
      list.items.push(made);
      return json({ ...wire(list.id), added: made.id });
    }
    if (method === 'DELETE') {
      const id = url.split('/').pop()!;
      for (const l of state.lists) l.items = l.items.filter((i) => i.id !== id);
      return json({ ok: true });
    }
    reads.push(url);
    return json(wire());
  });
  return { state, ticks, reads, fetcher };
}

const GROCERIES = (items: ShoppingItem[]) => ({ id: 'groceries', name: 'Groceries', items });

afterEach(() => cleanup());

async function open(h: ReturnType<typeof hub>, onError: ((...args: unknown[]) => void) | { onSaved: () => void } = vi.fn<(...args: unknown[]) => void>()) {
  const handlers = typeof onError === 'function' ? { onError } : { onError: vi.fn(), onSaved: onError.onSaved };
  const view = renderHook(() => useMealieShoppingList(h.fetcher, handlers));
  await waitFor(() => expect(view.result.current.state).toBe('ready'));
  return view;
}

describe('useMealieShoppingList', () => {
  it('folds what was ticked when the tab opened, and keeps a fresh tick in place', async () => {
    const h = hub([GROCERIES([item('milk', 'Milk'), item('bread', 'Bread', true)])]);
    const { result } = await open(h);
    expect(result.current.view.groups[0].items.map((i) => i.id)).toEqual(['milk']);
    expect(result.current.view.folded.map((i) => i.id)).toEqual(['bread']);

    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    expect(result.current.view.groups[0].items[0]).toMatchObject({ id: 'milk', checked: true });
    expect(result.current.counts).toEqual({ total: 2, got: 2 });
    await waitFor(() => expect(h.ticks).toHaveLength(1));
  });

  it('brings something put back in Mealie out of the fold, and it stays out when ticked again', async () => {
    const h = hub([GROCERIES([item('milk', 'Milk'), item('eggs', '4 eggs', true)])]);
    const { result } = await open(h);
    expect(result.current.view.folded.map((i) => i.id)).toEqual(['eggs']);

    h.state.lists[0].items[1].checked = false;
    await act(async () => { await result.current.retry(); });
    expect(result.current.view.folded).toEqual([]);
    expect(result.current.view.groups[0].items.map((i) => i.id)).toEqual(['eggs', 'milk']);

    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    expect(result.current.view.groups[0].items[0]).toMatchObject({ id: 'eggs', checked: true });
    expect(result.current.view.folded).toEqual([]);
  });

  it("puts a tick Mealie didn't take back, and names it", async () => {
    const onError = vi.fn();
    const h = hub([GROCERIES([item('milk', 'Milk'), item('eggs', '4 eggs')])]);
    const { result } = await open(h, onError);

    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    act(() => result.current.toggle(result.current.view.groups[0].items[1]));
    await waitFor(() => expect(h.ticks).toHaveLength(2));
    const refused = json({ error: "We couldn't reach Mealie.", failure: 'unreachable' }, 502);
    await act(async () => {
      h.ticks[0].settle(refused);
      h.ticks[1].settle(json({ error: "We couldn't reach Mealie.", failure: 'unreachable' }, 502));
    });
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    // Both springs back, one message naming both.
    expect(result.current.view.groups[0].items.map((i) => i.checked)).toEqual([false, false]);
    expect(onError).toHaveBeenCalledWith({ action: 'tick', items: ['Milk', '4 eggs'], problem: 'unreachable', gone: false });
  });

  it('reports a refusal that names no reason as no reason, not as Mealie being down', async () => {
    const onError = vi.fn();
    const h = hub([GROCERIES([item('milk', 'Milk')])]);
    const { result } = await open(h, onError);

    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    await waitFor(() => expect(h.ticks).toHaveLength(1));
    await act(async () => h.ticks[0].settle(json({ error: 'Failed to update the Mealie shopping list' }, 500)));
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError).toHaveBeenCalledWith({ action: 'tick', items: ['Milk'], problem: null, gone: false });
  });

  it('sends two taps on one item one after the other, so Mealie ends where the last tap left it', async () => {
    const h = hub([GROCERIES([item('milk', 'Milk')])]);
    const { result } = await open(h);

    // Two taps a moment apart: a change of mind, not a double tap.
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    now.mockReturnValue(1_000_000 + DOUBLE_TAP_MS + 100);
    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    now.mockRestore();
    expect(result.current.view.groups[0].items[0].checked).toBe(false);
    await waitFor(() => expect(h.ticks).toHaveLength(1));
    // The second waits for the first.
    await new Promise((r) => setTimeout(r, 20));
    expect(h.ticks).toHaveLength(1);
    await act(async () => h.ticks[0].settle(json({ changed: true })));
    await waitFor(() => expect(h.ticks).toHaveLength(2));
    expect(h.ticks.map((t) => t.checked)).toEqual([true, false]);
  });

  it('takes a quick double tap on one item as one tap', async () => {
    const h = hub([GROCERIES([item('milk', 'Milk'), item('eggs', 'Eggs')])]);
    const { result } = await open(h);

    const now = vi.spyOn(Date, 'now').mockReturnValue(2_000_000);
    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    now.mockReturnValue(2_000_000 + 120);
    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    // Another item right after is its own tap.
    act(() => result.current.toggle(result.current.view.groups[0].items[1]));
    now.mockRestore();
    expect(result.current.view.groups[0].items.map((i) => i.checked)).toEqual([true, true]);
    await waitFor(() => expect(h.ticks).toHaveLength(2));
    expect(h.ticks.map((t) => t.checked)).toEqual([true, true]);
  });

  it('says when a write went through, so an older "not saved" can go', async () => {
    const h = hub([GROCERIES([item('milk', 'Milk')])]);
    const onSaved = vi.fn();
    const { result } = await open(h, { onSaved });
    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    await waitFor(() => expect(h.ticks).toHaveLength(1));
    expect(onSaved).not.toHaveBeenCalled();
    await act(async () => h.ticks[0].settle(json({ changed: true })));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it('keeps a tick on screen through a read that started before Mealie took it', async () => {
    const h = hub([GROCERIES([item('milk', 'Milk')])]);
    const { result } = await open(h);

    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    await act(async () => { await result.current.retry(); });
    expect(result.current.view.groups[0].items[0].checked).toBe(true);
    await waitFor(() => expect(h.ticks).toHaveLength(1));
    h.state.lists[0].items[0].checked = true;
    await act(async () => h.ticks[0].settle(json({ changed: true })));
    await act(async () => { await result.current.retry(); });
    expect(result.current.view.groups[0].items[0].checked).toBe(true);
  });

  it("follows the family's list picked on another device, and says so", async () => {
    const h = hub([GROCERIES([item('milk', 'Milk')]), { id: 'costco', name: 'Costco run', items: [item('beans', 'Coffee beans')] }]);
    const { result } = await open(h);
    h.state.chosen = 'costco';
    await act(async () => { await result.current.retry(); });
    // Reads ask for the family's list, never the one this tab first showed.
    expect(h.reads.every((url) => !url.includes('list='))).toBe(true);
    expect(result.current.list?.name).toBe('Costco run');
    expect(result.current.notice).toEqual({ kind: 'moved', list: 'Costco run' });
  });

  it('says so when the list on screen was deleted in Mealie', async () => {
    const h = hub([{ id: 'party', name: 'Party supplies', items: [item('b', 'Balloons')] }, GROCERIES([item('milk', 'Milk')])]);
    const { result } = await open(h);
    h.state.lists = h.state.lists.filter((l) => l.id !== 'party');
    h.state.chosen = 'groceries';
    await act(async () => { await result.current.retry(); });
    expect(result.current.notice).toEqual({ kind: 'gone', from: 'Party supplies', list: 'Groceries' });
  });

  it('a pick says it is for everyone, takes no taps until it lands, and Undo goes back', async () => {
    const h = hub([GROCERIES([item('milk', 'Milk')]), { id: 'costco', name: 'Costco run', items: [item('beans', 'Coffee beans')] }]);
    const { result } = await open(h);
    act(() => result.current.choose('costco'));
    expect(result.current.choosing).toBe('costco');
    // The old list is still on screen: a tap must not land on it.
    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    await waitFor(() => expect(result.current.list?.name).toBe('Costco run'));
    expect(h.ticks).toHaveLength(0);
    expect(result.current.notice).toMatchObject({ kind: 'picked', list: 'Costco run' });

    const notice = result.current.notice;
    act(() => { if (notice?.kind === 'picked') notice.undo(); });
    await waitFor(() => expect(result.current.list?.name).toBe('Groceries'));
    expect(h.state.chosen).toBe('groceries');
    expect(result.current.notice).toBeNull();
  });

  it('ticking or adding something leaves the Undo of the recipes just put on the list', async () => {
    const h = hub([GROCERIES([item('milk', 'Milk'), item('bread', 'Bread')])]);
    // The recipes go on in one POST that names no list; the answer is the list itself.
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => (
      init?.method === 'POST' && !JSON.parse(init.body as string).text ? h.fetcher(url) : h.fetcher(url, init)
    ));
    const { result } = await open({ ...h, fetcher } as typeof h);
    await act(async () => { expect(await result.current.addRecipes([{ mealId: 'mealie:soup', times: 1 }])).toBe(true); });
    expect(result.current.notice).toMatchObject({ kind: 'recipes', count: 1 });
    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    expect(result.current.notice).toMatchObject({ kind: 'recipes' });
    await act(async () => { await result.current.add('Lemons'); });
    expect(result.current.notice).toMatchObject({ kind: 'recipes' });
  });

  it('adds something new with Undo, never twice, and puts back what was checked off', async () => {
    const h = hub([GROCERIES([item('milk', 'Milk'), item('bread', 'Bread', true)])]);
    const { result } = await open(h);

    await act(async () => { expect(await result.current.add('Lemons')).toBe(true); });
    expect(result.current.justAdded).toMatchObject({ kind: 'added', text: 'Lemons', list: 'Groceries' });
    expect(result.current.view.groups[0].items[0].text).toBe('Lemons');
    await act(async () => { result.current.justAdded?.undo?.(); });
    await waitFor(() => expect(result.current.list?.groups[0].items.map((i) => i.text)).toEqual(['Milk', 'Bread']));

    await act(async () => { expect(await result.current.add('milk')).toBe(true); });
    expect(result.current.justAdded).toMatchObject({ kind: 'already', text: 'Milk' });
    expect(h.state.lists[0].items).toHaveLength(2);

    await act(async () => { expect(await result.current.add('bread')).toBe(true); });
    expect(result.current.justAdded).toMatchObject({ kind: 'putBack', text: 'Bread' });
    await waitFor(() => expect(h.ticks.at(-1)).toMatchObject({ id: 'bread', checked: false }));
  });

  it("tells not reaching the hub apart from Mealie's problems", async () => {
    const h = hub([GROCERIES([item('milk', 'Milk')])]);
    const { result } = await open(h);
    h.state.down = true;
    await act(async () => { await result.current.retry(); });
    expect(result.current.stale).toBe(true);
    expect(result.current.problem).toBe('connection');
    h.state.down = false;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(result.current.stale).toBe(false));
  });

  it('keeps the saved address for Open Mealie when Mealie never answered', async () => {
    const fetcher = vi.fn(async () => json({ error: "We couldn't reach Mealie.", failure: 'unreachable', baseUrl: 'http://mealie.local' }, 502));
    const { result } = renderHook(() => useMealieShoppingList(fetcher, { onError: vi.fn(), planBaseUrl: 'http://old.local' }));
    await waitFor(() => expect(result.current.state).toBe('failed'));
    expect(result.current.problem).toBe('unreachable');
    expect(result.current.mealieUrl).toBe('http://mealie.local/shopping-lists');
  });

  it("opens the list on screen in Mealie, and the plan's address before the hub says one", async () => {
    const h = hub([GROCERIES([item('milk', 'Milk')])]);
    const { result } = renderHook(() => useMealieShoppingList(h.fetcher, { onError: vi.fn(), planBaseUrl: 'http://plan.local' }));
    expect(result.current.mealieUrl).toBe('http://plan.local/shopping-lists');
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(result.current.mealieUrl).toBe('http://mealie.local/shopping-lists/groceries');
  });

  it('counts what is left to get in each group as drawn', async () => {
    const h = hub([GROCERIES([item('milk', 'Milk'), item('eggs', 'Eggs'), item('bread', 'Bread', true)])]);
    const { result } = await open(h);
    expect(result.current.view.groups[0].left).toBe(2);
    act(() => result.current.toggle(result.current.view.groups[0].items[0]));
    // Ticked here and still drawn in place, so no longer left to get.
    expect(result.current.view.groups[0].items).toHaveLength(2);
    expect(result.current.view.groups[0].left).toBe(1);
  });

  it('passes a hub out of reach on as it is', async () => {
    const fetcher = vi.fn(async () => { throw new HubUnreachableError(); });
    await expect(loadMealieShopping(fetcher)).rejects.toBeInstanceOf(HubUnreachableError);
    await expect(tickMealieShoppingItem(fetcher, 'milk', true)).rejects.toBeInstanceOf(HubUnreachableError);
  });
});
