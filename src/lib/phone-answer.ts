/**
 * What every route of the phone app (`/api/phone/*`) does to its answer on
 * the way out, whoever is asking:
 *
 * - An app too old to work with this hub is told so before anything else
 *   (`426 app.tooOld`), instead of failing in some way nobody can explain.
 * - A refusal's `error` sentence is said in the household's language. The
 *   app shows that sentence as it arrives, and a German family read English
 *   off it. `code`, `params` and everything else stay as they are.
 * - A code that has more than one thing to say names its sentence in `words`
 *   (a PIN that is not one, under `phone.badRequest`; a wrong PIN, under the
 *   `invalid_password` the app knows). That field is for this file and never
 *   leaves the hub. `phone.kidView` names the PIN on a hub with no password.
 * - A refusal that left the route with no code (a body that is not JSON, one
 *   too large, something going wrong inside) is given one
 *   (`codeForBareAnswer`), and with it a sentence in that language.
 */
import { NextResponse } from 'next/server';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import { serverTranslate } from '@/i18n/server-translate';
import { kidLock } from './auth';
import { readConfigCached } from './config-cache';
import { APP_TOO_OLD_STATUS, appTooOld, appTooOldBody } from './phone-app';
import { codeForBareAnswer, phoneRefusalWords } from './phone-refusals';

/** The refusal for an app too old for this hub, or null for one that is not, and for anything that is not the app. */
function tooOldAnswer(request: Request): Response | null {
  if (!appTooOld(request.headers.get('user-agent'))) return null;
  return NextResponse.json(appTooOldBody(), { status: APP_TOO_OLD_STATUS, headers: { 'Cache-Control': 'no-store' } });
}

type Params = Record<string, string | number>;

/**
 * The sentence for a code. A phone in kid view is told what a grown-up
 * switches it back with, and on a hub with no password that is the
 * household's PIN and not a password, from every route that says it.
 */
async function wordsFor(code: string): Promise<string> {
  if (code === 'phone.kidView' && await kidLock() !== 'password') return 'refusals.phone.kidViewPin';
  return phoneRefusalWords(code);
}

/**
 * A refusal's body with its sentence in the household's language. The body
 * comes back as it was when it has no code, when the code has no sentence, or
 * when the language cannot be read: English is better than no answer.
 */
export async function bodyInHouseholdWords<T extends Record<string, unknown>>(body: T): Promise<T> {
  if (typeof body.code !== 'string') return body;
  try {
    const locale = (await readConfigCached()).settings.locale ?? DEFAULT_LOCALE;
    const t = await serverTranslate(locale, 'core');
    const key = typeof body.words === 'string' ? body.words : await wordsFor(body.code);
    const params = body.params && typeof body.params === 'object' ? body.params as Params : undefined;
    const said = t(key, params);
    return said === key ? body : { ...body, error: said };
  } catch {
    return body;
  }
}

/**
 * A refusal's body with a code, for one that came without: the code its
 * status stands for on the phone app's routes, or the body as it was.
 */
export function bodyWithCode<T extends Record<string, unknown>>(body: T, status: number): T {
  if (typeof body.code === 'string') return body;
  const code = codeForBareAnswer(status);
  return code ? { ...body, code } : body;
}

/** A refusal with a code and its `error` in the household's language. Anything else is passed on untouched. */
async function inHouseholdWords(answer: Response): Promise<Response> {
  if (answer.ok || !(answer.headers.get('content-type') ?? '').includes('application/json')) return answer;
  const body = await answer.clone().json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return answer;
  const coded = bodyWithCode(body, answer.status);
  const { words: _ours, ...said } = await bodyInHouseholdWords(coded);
  if (said === body || (!('words' in body) && said.error === body.error && said.code === body.code)) return answer;
  const headers = new Headers(answer.headers);
  headers.delete('content-length');
  return new NextResponse(JSON.stringify(said), { status: answer.status, headers });
}

/**
 * The answer of a route under `/api/phone/`: `answer` is the route itself,
 * and is not run for an app too old to be answered. `withPhoneAuth` calls
 * this for the routes a phone uses with its key; the few that are open before
 * that (hello, the two sign-ins) call it themselves.
 */
export async function answerPhoneApp(request: Request, answer: () => Promise<Response>): Promise<Response> {
  return inHouseholdWords(tooOldAnswer(request) ?? await answer());
}
