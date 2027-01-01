// app/api/[leagueSlug]/admin/cleanup/dismissals/route.ts
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { z } from 'zod';
import { authOptions } from '@/lib/auth';
import { getLeagueIdBySlug } from '@/lib/league-utils';
import { isLeagueOwner } from '@/lib/mcp/config';
import { changeDismissal, getCleanupDashboard } from '@/lib/services/cleanup-dashboard';
import { ServiceError } from '@/lib/services/errors';

interface RouteParams {
  params: Promise<{ leagueSlug: string }>;
}

const bodySchema = z.object({
  check: z.string().max(40),
  key: z.string().max(100).optional(),
  checkedAt: z.string().max(40),
});

async function change(action: 'dismiss' | 'restore', req: Request, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { leagueSlug } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) return NextResponse.json({ error: 'League not found' }, { status: 404 });
  if (!(await isLeagueOwner(session.user.uid, leagueId))) {
    return NextResponse.json({ error: 'Only an owner of the league can do this.' }, { status: 403 });
  }
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  try {
    await changeDismissal(action, leagueId, session.user.uid, body.data);
    return NextResponse.json(await getCleanupDashboard(leagueId, true));
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error(`[cleanup] Could not ${action}:`, (error as { code?: string }).code ?? error);
    return NextResponse.json({ error: 'This is not available right now.' }, { status: 503 });
  }
}

/** Dismisses one finding or a whole line, for everyone in the league. Answers with the new list. */
export async function POST(req: Request, context: RouteParams) {
  return change('dismiss', req, context);
}

/** Shows what was dismissed again. */
export async function DELETE(req: Request, context: RouteParams) {
  return change('restore', req, context);
}
