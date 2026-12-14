import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HUB_REQUEST_TIMEOUT_MS,
  HubUnreachableError,
  publicFetch,
  readJson,
  sendJsonWrite,
  sendRevisionedSave,
  STORAGE_REFUSED_EVENT,
  STORAGE_REFUSED_STATUS,
} from '../hub-request';
import { RefusalError } from '../refusal';

/** An answer whose headers arrived and whose body then fails with `reason`. */
function brokenBody(reason: unknown): Response {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"notes":['));
      controller.error(reason);
    },
  });
  return new Response(body, { status: 200 });
}

describe('readJson', () => {
  it('reads JSON, and an answer that is not JSON as nothing', async () => {
    expect(await readJson(new Response('{"notes":[]}'))).toEqual({ notes: [] });
    expect(await readJson(new Response(''))).toBeNull();
    expect(await readJson(new Response('<html>Bad gateway</html>', { status: 502 }))).toBeNull();
  });

  // A deadline that cut the body off read as an empty answer, and the phone
  // cleared its day notes and called the write saved.
  it('rejects an answer that never fully arrived', async () => {
    await expect(readJson(brokenBody(new HubUnreachableError()))).rejects.toBeInstanceOf(HubUnreachableError);
    await expect(readJson(brokenBody(new TypeError('network error')))).rejects.toBeInstanceOf(HubUnreachableError);
  });

  // Chromium ends a body the deadline cut off with a plain AbortError, not
  // the deadline's own error; it showed as "The user aborted a request."
  it('reads a body ended by an abort as the hub out of reach', async () => {
    await expect(readJson(brokenBody(new DOMException('The user aborted a request.', 'AbortError'))))
      .rejects.toBeInstanceOf(HubUnreachableError);
  });
});

describe('sendJsonWrite', () => {
  it('rejects a write whose answer was cut off rather than handing back nothing', async () => {
    const fetcher = async () => brokenBody(new HubUnreachableError());
    await expect(sendJsonWrite(fetcher, { url: '/api/day-notes', method: 'POST', body: {} }, 'Not saved'))
      .rejects.toBeInstanceOf(HubUnreachableError);
  });
});

describe('sendRevisionedSave', () => {
  interface Copy { list: string[]; revision: string }
  const asCopy = (json: unknown): Copy | null => {
    const d = json as Partial<Copy> | null;
    return d && Array.isArray(d.list) && typeof d.revision === 'string' ? { list: d.list, revision: d.revision } : null;
  };
  const answering = (status: number, body: unknown) => {
    const sent: RequestInit[] = [];
    const fetcher = async (_url: string, init?: RequestInit) => {
      sent.push(init ?? {});
      return new Response(JSON.stringify(body), { status });
    };
    return { fetcher, sent };
  };
  const request = { url: '/api/things', method: 'PUT' as const, body: { list: ['a'], revision: 'r1' } };

  it('sends the list as JSON and hands back the saved copy', async () => {
    const { fetcher, sent } = answering(200, { list: ['a'], revision: 'r2' });
    expect(await sendRevisionedSave(fetcher, request, asCopy, 'Not saved')).toEqual({ kind: 'saved', snapshot: { list: ['a'], revision: 'r2' } });
    expect(sent[0].method).toBe('PUT');
    expect(JSON.parse(sent[0].body as string)).toEqual({ list: ['a'], revision: 'r1' });
  });

  it('reports a 409 about the revision as a conflict carrying the hub\'s copy', async () => {
    const { fetcher } = answering(409, { error: 'Somebody else changed it', code: 'things.revision', reason: 'revision', list: ['b'], revision: 'r9' });
    expect(await sendRevisionedSave(fetcher, request, asCopy, 'Not saved')).toEqual({ kind: 'conflict', snapshot: { list: ['b'], revision: 'r9' } });
  });

  it('reports a conflict that came back without the copy as one with nothing to adopt', async () => {
    const { fetcher } = answering(409, { reason: 'revision' });
    expect(await sendRevisionedSave(fetcher, request, asCopy, 'Not saved')).toEqual({ kind: 'conflict', snapshot: null });
  });

  // The same routes answer 409 for a person who left the family; adopting the
  // hub's copy for that threw the change away to explain a race that never happened.
  it('rejects any other 409 as the refusal it is', async () => {
    const { fetcher } = answering(409, { error: 'Someone was removed', code: 'family.memberRemoved', reason: 'member', list: ['b'], revision: 'r9' });
    const failure = await sendRevisionedSave(fetcher, request, asCopy, 'Not saved').catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(RefusalError);
    expect((failure as RefusalError).code).toBe('family.memberRemoved');
  });

  it('rejects an OK answer that is not a copy rather than calling it saved', async () => {
    const { fetcher } = answering(200, { ok: true });
    await expect(sendRevisionedSave(fetcher, request, asCopy, 'Not saved')).rejects.toThrow('Not saved');
  });

  it('rejects an answer that was cut off as the hub out of reach', async () => {
    const fetcher = async () => brokenBody(new HubUnreachableError());
    await expect(sendRevisionedSave(fetcher, request, asCopy, 'Not saved')).rejects.toBeInstanceOf(HubUnreachableError);
  });

  it('lets a client with its own error class build the refusal', async () => {
    class Mine extends Error {}
    const { fetcher } = answering(500, { error: 'Broken' });
    await expect(sendRevisionedSave(fetcher, request, asCopy, (json) => new Mine((json as { error: string }).error))).rejects.toBeInstanceOf(Mine);
  });
});

describe('publicFetch', () => {
  /** A hub that never answers: the request ends only when its signal fires. */
  const hung = () => vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  }));

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('ends a request the hub never answers as the hub out of reach', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hung());
    const failure = publicFetch('/api/health').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(HUB_REQUEST_TIMEOUT_MS - 1);
    let settled = false;
    void failure.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await failure).toBeInstanceOf(HubUnreachableError);
  });

  it('takes a shorter deadline from its caller', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hung());
    const failure = publicFetch('/api/health', { timeoutMs: 5_000 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await failure).toBeInstanceOf(HubUnreachableError);
  });

  it('reports a dropped connection as the hub out of reach', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(publicFetch('/api/health')).rejects.toBeInstanceOf(HubUnreachableError);
  });

  it('hands a 401 back as an answer and sends the page nowhere', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    expect((await publicFetch('/api/auth/login', { method: 'POST' })).status).toBe(401);
  });

  it('tells the page when the hub could not save, and only then', async () => {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    const heard = vi.fn();
    page.addEventListener(STORAGE_REFUSED_EVENT, heard);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"code":"storage.cannotWrite"}', { status: STORAGE_REFUSED_STATUS })));
    expect((await publicFetch('/api/chores', { method: 'POST' })).status).toBe(507);
    expect(heard).toHaveBeenCalledTimes(1);

    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 400 })));
    await publicFetch('/api/chores', { method: 'POST' });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("rejects with the caller's own cancel untouched", async () => {
    vi.stubGlobal('fetch', hung());
    const controller = new AbortController();
    const failure = publicFetch('/api/health', { signal: controller.signal }).catch((e: unknown) => e);
    const mine = new Error('left the page');
    controller.abort(mine);
    expect(await failure).toBe(mine);
  });
});
