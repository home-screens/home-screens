import { requireSource } from '@/lib/module-offer-refusal';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { fetchWithTimeout, parseJsonBody, requireSecret, withDisplayAuth, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { cache as todoistCache } from '@/app/api/todoist/route';
import { requireGrownUp } from '@/lib/grown-up-gate';

export const dynamic = 'force-dynamic';

const TODOIST_API = 'https://api.todoist.com/api/v1';
const TASK_ID_RE = /^[A-Za-z0-9]+$/;

// Display-auth: accepts a logged-in session OR the display's Bearer token, so
// the kiosk can close tasks without a login but LAN strangers can't mutate the
// user's external Todoist account. Stronger than /api/chores because this
// endpoint causes irreversible-from-here side effects on a third-party service.
export const POST = withDisplayAuth(async (request: NextRequest) => {
  requireSource('todoist');
  const body = await parseJsonBody<{ taskId?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const taskId = typeof body?.taskId === 'string' ? body.taskId : '';

  if (!taskId || !TASK_ID_RE.test(taskId)) {
    return NextResponse.json({ error: 'Invalid taskId' }, { status: 400 });
  }

  // A closed task cannot be opened again from here, so it may need the grown-up code.
  const grownUp = await requireGrownUp(request, 'todoist-close');
  if (grownUp) return grownUp;

  const token = await requireSecret('todoist_token', 'Todoist');
  if (token instanceof NextResponse) return token;

  const res = await fetchWithTimeout(`${TODOIST_API}/tasks/${taskId}/close`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    return NextResponse.json(
      { error: 'Failed to close Todoist task', detail },
      { status: res.status === 401 || res.status === 403 ? res.status : 502 },
    );
  }

  todoistCache.clear();

  return NextResponse.json({ ok: true });
}, 'Failed to close Todoist task');
