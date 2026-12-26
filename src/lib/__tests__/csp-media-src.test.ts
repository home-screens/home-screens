import { describe, it, expect } from 'vitest';
// Repo-root config, three levels up from src/lib/__tests__/.
import nextConfig from '../../../next.config.mjs';

/**
 * A video given by its web address plays from that raw cross-origin URL in
 * a <video> element. Without an explicit media-src,
 * CSP falls back to default-src 'self' and blocks every clip. Guard the
 * directive so a future CSP edit can't silently re-break remote video.
 */
describe('CSP allows remote media', () => {
  it('includes a media-src directive that permits https', async () => {
    if (!nextConfig.headers) throw new Error('next config has no headers()');
    const groups = await nextConfig.headers();
    const catchAll = groups.find((g: { source: string }) => g.source === '/(.*)');
    const csp = catchAll?.headers.find(
      (h: { key: string }) => h.key === 'Content-Security-Policy',
    )?.value as string;

    const mediaSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('media-src'));
    expect(mediaSrc, 'media-src directive present').toBeTruthy();
    // Every source the slideshows rely on: same-origin library files ('self'),
    // object-URL previews (blob:), remote CDNs (https:), LAN servers like
    // Immich (http:), and inline posters (data:), mirroring img-src.
    for (const source of ["'self'", 'blob:', 'https:', 'http:', 'data:']) {
      expect(mediaSrc, `media-src permits ${source}`).toContain(source);
    }
  });
});

/** An SVG opened by itself is a page of its own, and could run a script as whoever is signed in. */
describe('CSP of a picture opened by itself', () => {
  it.each(['/api/backgrounds/serve', '/backgrounds/:path*'])('lets nothing run at %s, and comes after the rule for every page', async (source) => {
    const groups = await nextConfig.headers!();
    const at = groups.findIndex((g: { source: string }) => g.source === source);
    const csp = groups[at]?.headers.find((h: { key: string }) => h.key === 'Content-Security-Policy')?.value;
    expect(csp).toMatch(/^default-src 'none';/);
    expect(csp).toMatch(/; sandbox$/);
    // The last rule that matches is the one that is sent.
    expect(at).toBeGreaterThan(groups.findIndex((g: { source: string }) => g.source === '/(.*)'));
  });
});

/**
 * The phone app's web view cannot hold a page to its own Home Screens by
 * itself, a redirect's hops and sockets least of all, and at home the page
 * comes over plain http. So the pages it loads say it themselves.
 */
describe('CSP of the pages the phone app shows', () => {
  const PAGES = ['/remote', '/remote/:path*', '/chores', '/chores/:path*', '/login'];
  const directives = async (source: string) => {
    const groups = await nextConfig.headers!();
    const csp = groups.find((g: { source: string }) => g.source === source)?.headers.find((h: { key: string }) => h.key === 'Content-Security-Policy')?.value as string;
    return new Map(csp.split(';').map((part) => part.trim().split(' ')).map(([name, ...sources]) => [name, sources]));
  };

  it.each(PAGES)('keeps what %s asks for to this hub, and comes after the rule for every page', async (source) => {
    const groups = await nextConfig.headers!();
    expect(groups.findIndex((g: { source: string }) => g.source === source)).toBeGreaterThan(groups.findIndex((g: { source: string }) => g.source === '/(.*)'));
    const policy = await directives(source);
    expect(policy.get('default-src')).toEqual(["'self'"]);
    // Requests, sockets, forms, frames, fonts and what a manifest names: this hub and nothing else.
    for (const name of ['manifest-src', 'worker-src', 'base-uri', 'form-action']) expect(policy.get(name), name).toEqual(["'self'"]);
    for (const name of ['frame-src', 'object-src']) expect(policy.get(name), name).toEqual(["'none'"]);
    expect(policy.get('font-src')).toEqual(["'self'", 'data:']);
    expect(policy.get('media-src')).toEqual(["'self'", 'blob:']);
    // `next dev` reloads the page over a socket; a built hub opens none.
    expect(policy.get('connect-src')).toEqual(process.env.NODE_ENV === 'production' ? ["'self'"] : ["'self'", 'ws:', 'wss:']);
  });

  it('names no other address anywhere but the two the painting on a wall comes from, and those only for a picture over https', async () => {
    const policy = await directives('/remote');
    const elsewhere = [...policy].flatMap(([name, sources]) => sources.filter((source) => /^(?:https?|wss?):/.test(source) && !(name === 'connect-src' && /^wss?:$/.test(source))).map((source) => `${name} ${source}`));
    expect(elsewhere).toEqual(['img-src https://commons.wikimedia.org', 'img-src https://upload.wikimedia.org']);
    expect(policy.get('img-src')).not.toContain('https:');
    expect(policy.get('img-src')).not.toContain('http:');
  });
});
