/**
 * Where to go after signing in. `callbackUrl` comes from the address bar, so
 * anyone can craft it: only a path on this site is accepted. Parsing it the way
 * a browser does catches tricks like "//evil.com", "/\evil.com" and "javascript:".
 */
export function safeCallbackPath(callbackUrl: string | null, fallback: string): string {
  if (!callbackUrl?.startsWith('/')) return fallback;
  const base = 'https://this-site.invalid';
  try {
    const url = new URL(callbackUrl, base);
    // A path like "/.//evil.com" stays on this host but normalises to "//evil.com"
    if (url.origin !== base || url.pathname.startsWith('//')) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}
