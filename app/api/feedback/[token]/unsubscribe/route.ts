import { NextRequest } from 'next/server';
import { clientIp, isRateLimited, json, tooManyRequests } from '@/lib/mcp/http';
import { ServiceError } from '@/lib/services/errors';
import { setEmailChoice } from '@/lib/services/game-feedback';

/**
 * Stops the optional emails to the player of this link, or with { choice: "in" }
 * starts them again. Mail programs call it too, for their own unsubscribe button:
 * they post a form (RFC 8058), so whatever isn't our JSON means unsubscribe.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  // High: a mail company sends all its users' clicks from a few addresses
  if (isRateLimited(`unsubscribe:${clientIp(request.headers)}`, 300)) return tooManyRequests();
  const body = await request.json().catch(() => null);
  const choice = body?.choice === 'in' ? 'in' : 'out';
  try {
    await setEmailChoice((await params).token, choice);
    return json({ choice });
  } catch (error) {
    if (error instanceof ServiceError) return json({ error: error.message }, error.status);
    console.error('[feedback] Could not save an email choice:', (error as { code?: string })?.code ?? 'unknown');
    return json({ error: 'That could not be saved. Try again in a moment.' }, 500);
  }
}
