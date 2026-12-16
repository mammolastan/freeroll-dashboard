import { prisma } from '@/lib/prisma';

export type LeagueRole = 'owner' | 'admin' | null;

export async function getLeagueRole(
  playerUid: string,
  leagueId: number
): Promise<LeagueRole> {
  const row = await prisma.league_roles.findUnique({
    where: {
      unique_member: { league_id: leagueId, player_uid: playerUid },
    },
    select: { role: true },
  });
  if (!row) return null;
  return row.role as LeagueRole;
}

export function canAccessAdmin(role: LeagueRole): boolean {
  return role === 'owner' || role === 'admin';
}

export function canManageRoles(role: LeagueRole): boolean {
  return role === 'owner';
}

/**
 * Whether `actorUid` may change how `targetUid` signs in, or delete them.
 * Anyone holding a league role is protected: only an owner of every league where
 * the target has a role may do it. Otherwise an admin could point an owner's
 * email at themselves and reset the password.
 */
export async function canManageAccount(
  actorUid: string,
  targetUid: string
): Promise<boolean> {
  if (actorUid === targetUid) return true;

  const targetRoles = await prisma.league_roles.findMany({
    where: { player_uid: targetUid },
    select: { league_id: true },
  });

  for (const { league_id } of targetRoles) {
    if (!canManageRoles(await getLeagueRole(actorUid, league_id))) return false;
  }
  return true;
}
