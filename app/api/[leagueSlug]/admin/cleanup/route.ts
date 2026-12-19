// app/api/[leagueSlug]/admin/cleanup/route.ts
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { FINDING_TEXT } from '@/lib/cleanup-findings';
import { canAccessAdmin, getLeagueRole } from '@/lib/league-auth';
import { getLeagueConfig } from '@/lib/league-config';
import { getLeagueIdBySlug } from '@/lib/league-utils';
import { checkPage } from '@/lib/mcp/hygiene';
import { latestCleanup } from '@/lib/services/cleanup-digest';
import { ADMIN_PAGES } from '@/types/settings-catalog';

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

  let latest: Awaited<ReturnType<typeof latestCleanup>>;
  try {
    latest = await latestCleanup(leagueId);
  } catch (error) {
    // The table is created by hand (prisma/sql): until then the dashboard leaves the box out
    console.error('[cleanup] Stored findings could not be read:', (error as { code?: string }).code ?? error);
    return NextResponse.json({ error: 'Not available' }, { status: 503 });
  }
  const { timezone } = await getLeagueConfig(leagueId);
  return NextResponse.json({
    timezone,
    checkedAt: latest?.checkedAt ?? null,
    findings: (latest?.findings ?? [])
      // A check that was removed from the code since
      .filter(({ check }) => check in FINDING_TEXT)
      .map(({ check, severity, count, examples }) => ({
        check,
        severity,
        text: FINDING_TEXT[check].says(count),
        whatToDo: FINDING_TEXT[check].whatToDo,
        examples,
        more: Math.max(0, examples.length && count - examples.length),
        page: { name: ADMIN_PAGES[checkPage(check)], path: checkPage(check) },
      })),
  });
}
