// app/api/[leagueSlug]/admin/cleanup/route.ts
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { canAccessAdmin, getLeagueRole } from '@/lib/league-auth';
import { getLeagueIdBySlug } from '@/lib/league-utils';
import { isLeagueOwner } from '@/lib/mcp/config';
import { getCleanupDashboard } from '@/lib/services/cleanup-dashboard';

interface RouteParams {
  params: Promise<{ leagueSlug: string }>;
}

/** What the last weekly check found, for the admin dashboard. */
export async function GET(_req: Request, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { leagueSlug } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) return NextResponse.json({ error: 'League not found' }, { status: 404 });
  if (!canAccessAdmin(await getLeagueRole(session.user.uid, leagueId))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const isOwner = await isLeagueOwner(session.user.uid, leagueId);
  try {
    return NextResponse.json(await getCleanupDashboard(leagueId, isOwner));
  } catch (error) {
    // The table is created by hand (prisma/sql): until then the dashboard leaves the box out
    console.error('[cleanup] Stored findings could not be read:', (error as { code?: string }).code ?? error);
    return NextResponse.json({ error: 'Not available' }, { status: 503 });
  }
}
