import { describe, it, expect } from 'vitest';
import { readSource, sourceFiles } from './source-guards';

/**
 * Every answer of a route under `/api/phone/` leaves through
 * `answerPhoneApp` (`src/lib/phone-answer.ts`): an app too old for this hub
 * is told to update before anything else, a refusal's sentence is in the
 * household's language, and an answer with no code is given one. A route
 * the phone uses with its key gets that from `withPhoneAuth`; one that is
 * open before that calls `answerPhoneApp` itself, as the first thing it does.
 *
 * A new route written without either would answer an old app with whatever
 * went wrong first, in English, and nothing else would notice.
 */
const HANDLER = /export\s+(?:const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=\s*|async\s+function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\([^)]*\)[^{]*\{\s*)([\s\S]{0,160})/g;
/** How a handler may begin: built by `withPhoneAuth`, or an arrow or a function whose whole answer is `answerPhoneApp(...)`. */
const THROUGH_THE_DOOR = /^(?:withPhoneAuth\b|async\s*\([^)]*\)\s*=>\s*answerPhoneApp\(|return\s+answerPhoneApp\()/;

describe('a route of the phone app', () => {
  const routes = sourceFiles(['src/app/api/phone']).filter((file) => file.endsWith('/route.ts'));
  const handlers = routes.flatMap((file) => [...readSource(file).matchAll(HANDLER)].map((match) => ({ file, method: match[1] ?? match[2], begins: match[3] })));

  it('is found, every one of them', () => {
    // If these shrink the pattern went stale; a new route is checked below like the rest.
    expect(routes.length).toBeGreaterThanOrEqual(14);
    expect(handlers.length).toBeGreaterThanOrEqual(17);
    // No route file without a handler this found: one exported some other way would slip past.
    expect(routes.filter((file) => !handlers.some((handler) => handler.file === file))).toEqual([]);
    for (const file of routes) {
      const exported = readSource(file).match(/export\s+(?:const|async\s+function|function)\s+(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g) ?? [];
      expect(handlers.filter((handler) => handler.file === file), file).toHaveLength(exported.length);
    }
  });

  it('answers through withPhoneAuth or answerPhoneApp', () => {
    const offenders = handlers.filter(({ begins }) => !THROUGH_THE_DOOR.test(begins)).map(({ file, method }) => `${method} ${file}`);
    expect(offenders, `These handlers under /api/phone/ do not answer through withPhoneAuth (src/lib/phone-auth.ts) or answerPhoneApp (src/lib/phone-answer.ts), so an app too old for this hub is not told to update and a refusal is not in the household's language:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('would be caught if it answered by itself', () => {
    const begins = (source: string) => [...source.matchAll(HANDLER)].map((match) => THROUGH_THE_DOOR.test(match[3]));
    expect(begins('export async function GET(request: NextRequest): Promise<Response> {\n  return NextResponse.json({ app: 1 });\n}')).toEqual([false]);
    expect(begins('export const POST = withAuth(async (request) => NextResponse.json({}), \'Failed\');')).toEqual([false]);
    expect(begins('export const POST = async (request: NextRequest) => makeKey(request);')).toEqual([false]);
    expect(begins('export async function GET(request: NextRequest): Promise<Response> {\n  return answerPhoneApp(request, async () => NextResponse.json({ app: 1 }));\n}')).toEqual([true]);
  });
});
