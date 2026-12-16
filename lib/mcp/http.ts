import { NextResponse } from 'next/server';

const NO_STORE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

/** For the few errors a person sees directly in their browser. */
export function plainText(message: string, status: number) {
  return new NextResponse(message, { status, headers: NO_STORE });
}

/** Same answer whether the feature is off or the league isn't switched on. */
export function notFound() {
  return json({ error: 'not_found' }, 404);
}

/**
 * One line per sign-in event, so a failed connection can be diagnosed from the
 * server log. Never pass codes, tokens, state values or personal details.
 */
export function logMcp(event: string, details: Record<string, string | number | undefined> = {}) {
  console.log(`[mcp] ${event} ${JSON.stringify(details)}`);
}

/** Visitor address as reported by Cloudflare, else by the proxy in front of Next. */
export function clientIp(headers: Headers): string {
  return (
    headers.get('cf-connecting-ip') ??
    headers.get('x-forwarded-for')?.split(',').pop()?.trim() ??
    'unknown'
  );
}

// In memory is enough: one PM2 process serves the whole site.
const WINDOW_MS = 60_000;
const MAX_KEYS = 10_000;
const hits = new Map<string, { count: number; resetAt: number }>();

/** True when `key` has been used more than `limit` times in the current minute. */
export function isRateLimited(key: string, limit: number): boolean {
  const now = Date.now();
  const entry = hits.get(key);
  if (entry && entry.resetAt > now) return ++entry.count > limit;

  if (hits.size >= MAX_KEYS) {
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    if (hits.size >= MAX_KEYS) return true;
  }
  hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
  return false;
}

export function tooManyRequests() {
  return json({ error: 'too_many_requests' }, 429, { 'Retry-After': '60' });
}

/** Reads a form body, or null if it isn't one, is too large, or repeats a field. */
export async function readForm(request: Request): Promise<Record<string, string> | null> {
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') return null;

  const text = await readText(request, 32 * 1024);
  if (text === null) return null;

  const fields: Record<string, string> = Object.create(null);
  for (const [name, value] of new URLSearchParams(text)) {
    if (name in fields) return null; // OAuth forbids repeated parameters
    fields[name] = value;
  }
  return fields;
}

/** Reads at most `maxBytes`, stopping early so a huge body is never held in memory. */
export async function readText(
  source: Request | Response,
  maxBytes: number
): Promise<string | null> {
  if (!source.body) return '';
  const reader = source.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString('utf8');
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}
