import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getLeagueRole, canAccessAdmin } from '@/lib/league-auth';

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions);
  const user = session?.user;

  if (!user?.uid) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const reviewId = parseInt(id);
  if (isNaN(reviewId)) {
    return NextResponse.json({ error: 'Invalid review id' }, { status: 400 });
  }

  try {
    // Fetch the review to check ownership
    const rows: any[] = await prisma.$queryRaw`
      SELECT r.id, r.reviewer_uid, p.league_id
      FROM player_reviews r
      LEFT JOIN players_v2 p ON p.uid = r.reviewed_uid
      WHERE r.id = ${reviewId}
      LIMIT 1
    `;

    if (rows.length === 0) {
      return NextResponse.json({ error: 'Review not found' }, { status: 404 });
    }

    const isOwner = rows[0].reviewer_uid === user.uid;

    // Admins may only remove reviews about players in a league they run.
    // The player's own league is used; player_reviews.league_id is client-supplied.
    const leagueId = rows[0].league_id;
    const role = leagueId ? await getLeagueRole(user.uid, Number(leagueId)) : null;
    const hasAdminAccess = canAccessAdmin(role);

    if (!isOwner && !hasAdminAccess) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    await prisma.$executeRaw`DELETE FROM player_reviews WHERE id = ${reviewId}`;

    console.log(`[player-reviews DELETE] id=${reviewId} by=${user.uid}`);

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[player-reviews DELETE] error:', err);
    return NextResponse.json({ error: 'Failed to delete review' }, { status: 500 });
  }
}
