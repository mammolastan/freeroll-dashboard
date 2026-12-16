import { NextResponse } from 'next/server';
import { isMcpEnabled } from '@/lib/mcp/config';
import { revokeByToken } from '@/lib/mcp/connections';
import { clientIp, isRateLimited, json, notFound, readForm, tooManyRequests } from '@/lib/mcp/http';

export const dynamic = 'force-dynamic';

/** Lets an assistant end its own connection (RFC 7009). Unknown tokens also get a 200. */
export async function POST(request: Request) {
  if (!isMcpEnabled()) return notFound();
  if (isRateLimited(`revoke:${clientIp(request.headers)}`, 30)) return tooManyRequests();

  const form = await readForm(request);
  if (!form?.token || !form.client_id) return json({ error: 'invalid_request' }, 400);

  await revokeByToken(form.token, form.client_id);
  return new NextResponse(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
