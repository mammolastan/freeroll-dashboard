// app/api/[leagueSlug]/admin/cleanup/test-email/route.ts
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getLeagueIdBySlug } from '@/lib/league-utils';
import { isLeagueOwner } from '@/lib/mcp/config';
import { sendTestDigest } from '@/lib/services/cleanup-digest';
import { ServiceError } from '@/lib/services/errors';

interface RouteParams {
  params: Promise<{ leagueSlug: string }>;
}

/** Sends this week's cleanup email to the signed-in owner only, once a week. Takes no input. */
export async function POST(_req: Request, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { leagueSlug } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) return NextResponse.json({ error: 'League not found' }, { status: 404 });
  if (!(await isLeagueOwner(session.user.uid, leagueId))) {
    return NextResponse.json({ error: 'Only an owner of the league can do this.' }, { status: 403 });
  }

  try {
    await sendTestDigest(leagueId, session.user.uid);
    return NextResponse.json({ sent: true });
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[cleanup] Test email failed:', (error as { code?: string }).code ?? error);
    return NextResponse.json({ error: 'The test email is not available right now.' }, { status: 503 });
  }
}
