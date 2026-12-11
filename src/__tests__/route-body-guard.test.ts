import { describe, it, expect } from 'vitest';
import { codeMatches, describeHits, readSource, sourceFiles, type GuardHit } from './source-guards';

/**
 * A route reads its JSON body through `parseJsonBody`, which stops at a byte
 * cap before anything is parsed and answers a body that does not parse with
 * one sentence. `request.json()` does neither: it holds whatever a caller
 * sends, however large, and a route that catches its failure tends to read a
 * body cut off on the way as no body at all.
 */

/** Names a route gives the request it was handed, beside the ones it types. */
const USUAL_NAMES = ['request', 'req'];
/** A parameter or variable typed as a request: `(r: NextRequest)`. */
const TYPED_REQUEST = /\b([A-Za-z_$][\w$]*)\s*\??:\s*(?:Next)?Request\b/g;

/** Every `<request>.json()` in a file's code, a `.clone()` in between included. */
function bareJsonReads(file: string, source: string): GuardHit[] {
  const names = new Set(USUAL_NAMES);
  for (const m of source.matchAll(TYPED_REQUEST)) names.add(m[1]);
  const escaped = [...names].map((name) => name.replace(/\$/g, '\\$'));
  const read = new RegExp(`(?<![\\w$.])(?:${escaped.join('|')})\\s*(?:\\.\\s*clone\\s*\\(\\s*\\)\\s*)?\\.\\s*json\\s*\\(`, 'g');
  return codeMatches(file, source, read).map(({ file: f, line, text }) => ({ file: f, line, text }));
}

describe('reading a request body in an API route', () => {
  const routes = sourceFiles(['src/app/api'], /^route\.ts$/);

  it('goes through parseJsonBody, never request.json()', () => {
    const hits = routes.flatMap((file) => bareJsonReads(file, readSource(file)));
    expect(
      hits,
      `Read the body with parseJsonBody (from @/lib/api-utils). It caps the size (pass { maxBytes } with a named constant when the body is really bigger than a few short fields) and refuses a body that does not parse; { allowEmpty: true } is for a route whose body is optional.\n${describeHits(hits)}`,
    ).toEqual([]);
  });

  it('still looks at the routes', () => {
    expect(routes.length).toBeGreaterThan(150);
    expect(routes).toContain('src/app/api/display/[action]/route.ts');
  });

  it('finds a bare read however the request is named, and leaves answers from other services alone', () => {
    const found = (source: string) => bareJsonReads('src/app/api/sample/route.ts', source).length;
    expect(found('export async function POST(request: NextRequest) { return request.json(); }')).toBe(1);
    expect(found('export const POST = withAuth(async (req) => { const b = await req.json().catch(() => null); });')).toBe(1);
    expect(found('export async function POST(incoming: Request) { return incoming.clone().json(); }')).toBe(1);
    expect(found('export async function POST(request: NextRequest) {\n  // request.json() would not be capped\n  return parseJsonBody(request);\n}')).toBe(0);
    expect(found('const res = await fetch(url); const data = await res.json(); return NextResponse.json(data);')).toBe(0);
    expect(found('const failure = await other(request); return NextResponse.json(await failure.json());')).toBe(0);
  });
});
