import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getLeagueIdBySlug } from '@/lib/league-utils';
import { getLeagueRole, canAccessAdmin } from '@/lib/league-auth';
import { getLeagueConfig, saveLeagueConfig } from '@/lib/league-config';
import { LeagueConfig } from '@/types/league-config';
import { prisma } from '@/lib/prisma';
import { isBlindScheduleAvailable } from '@/lib/blind-schedules';

const MAX_START_POINTS = 1000;

interface RouteParams {
  params: Promise<{ leagueSlug: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { leagueSlug } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) {
    return NextResponse.json({ error: 'League not found' }, { status: 404 });
  }

  const role = await getLeagueRole(session.user.uid, leagueId);
  if (!canAccessAdmin(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const config = await getLeagueConfig(leagueId);
  return NextResponse.json({ config, role });
}

export async function PUT(req: NextRequest, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { leagueSlug } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) {
    return NextResponse.json({ error: 'League not found' }, { status: 404 });
  }

  const role = await getLeagueRole(session.user.uid, leagueId);
  if (!canAccessAdmin(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: Partial<LeagueConfig> & { leagueName?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { defaultBlindScheduleId, defaultStartPoints } = body.gameDefaults ?? {};
  if (
    defaultStartPoints !== undefined &&
    !(Number.isInteger(defaultStartPoints) && defaultStartPoints >= 0 && defaultStartPoints <= MAX_START_POINTS)
  ) {
    return NextResponse.json(
      { error: `Start points must be a whole number from 0 to ${MAX_START_POINTS}` },
      { status: 400 }
    );
  }
  if (
    defaultBlindScheduleId !== undefined &&
    defaultBlindScheduleId !== null &&
    !(await isBlindScheduleAvailable(defaultBlindScheduleId, leagueId))
  ) {
    return NextResponse.json(
      { error: 'That blind schedule is not available to this league' },
      { status: 400 }
    );
  }

  // Handle leagueName separately - save to leagues.name column
  if (body.leagueName !== undefined) {
    await prisma.leagues.update({
      where: { id: leagueId },
      data: { name: body.leagueName },
    });
    // Remove from body so it doesn't get saved to league_settings JSON
    delete body.leagueName;
  }

  await saveLeagueConfig(leagueId, body);

  console.log(`[admin/config] League ${leagueId} config updated by ${session.user.uid}`);

  const updated = await getLeagueConfig(leagueId);
  return NextResponse.json({ config: updated });
}
