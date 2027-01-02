import { prisma } from '@/lib/prisma';

/**
 * Who may use Stats Plus: the one place that decides it, for the pages and for a
 * player's own assistant alike. Today that is everyone with an account in the
 * league. When Stats Plus becomes a paid extra, check that here. Assistants are
 * asked again on every call, so one stops working as soon as this says no.
 */
export async function hasStatsPlus(playerUid: string, leagueId: number): Promise<boolean> {
  const player = await prisma.players_v2.findUnique({
    where: { uid: playerUid },
    select: { league_id: true },
  });
  return player?.league_id === leagueId;
}
