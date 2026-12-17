import { prisma } from '@/lib/prisma';

/** Default blind_schedules.id for new games ("Standard" system schedule). */
export const DEFAULT_BLIND_SCHEDULE_ID = '1';

export interface BlindScheduleOption {
  id: number;
  name: string;
  isSystem: boolean;
}

/** Schedules a league may use: active, and either a system schedule or its own. */
export const availableToLeague = (leagueId: number) => ({
  is_active: true,
  OR: [{ league_id: null }, { league_id: leagueId }],
});

export async function getAvailableBlindSchedules(leagueId: number): Promise<BlindScheduleOption[]> {
  const rows = await prisma.blindSchedule.findMany({
    where: availableToLeague(leagueId),
    select: { id: true, name: true, league_id: true },
    orderBy: { name: 'asc' },
  });
  return rows
    .map((r) => ({ id: r.id, name: r.name, isSystem: r.league_id === null }))
    .sort((a, b) => Number(b.isSystem) - Number(a.isSystem));
}

export async function isBlindScheduleAvailable(scheduleId: number, leagueId: number): Promise<boolean> {
  if (!Number.isInteger(scheduleId) || scheduleId <= 0) return false;
  const row = await prisma.blindSchedule.findFirst({
    where: { id: scheduleId, ...availableToLeague(leagueId) },
    select: { id: true },
  });
  return row !== null;
}

/**
 * Pick the schedule a new game starts with: the first candidate the league can
 * actually use, otherwise the Standard schedule.
 */
export async function resolveNewGameBlindSchedule(
  leagueId: number,
  candidates: unknown[]
): Promise<string> {
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined || candidate === '') continue;
    const id = Number(candidate);
    if (await isBlindScheduleAvailable(id, leagueId)) return String(id);
  }
  return DEFAULT_BLIND_SCHEDULE_ID;
}
