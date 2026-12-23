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
