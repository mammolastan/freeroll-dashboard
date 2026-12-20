import { NextRequest } from 'next/server';
import { clientIp, isRateLimited, json } from '@/lib/mcp/http';
import { ServiceError } from '@/lib/services/errors';
import { feedbackAnswer, saveFeedback } from '@/lib/services/game-feedback';

/**
 * Saves a player's feedback. No login: the signed link is the permission. Only
 * POST changes anything, because mail scanners open every link in an email.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (isRateLimited(`feedback:${clientIp(request.headers)}`, 60)) {
    return json({ error: 'Too many tries. Wait a minute and try again.' }, 429, { 'Retry-After': '60' });
  }
  const body = feedbackAnswer.safeParse(await request.json().catch(() => null));
  if (!body.success) return json({ error: 'That answer could not be read. Reload the page and try again.' }, 400);

  try {
    const { token } = await params;
    return json({ answer: await saveFeedback(token, body.data) });
  } catch (error) {
    if (error instanceof ServiceError) return json({ error: error.message }, error.status);
    console.error('[feedback] Could not save:', error);
    return json({ error: 'Your feedback could not be saved. Try again in a moment.' }, 500);
  }
}
