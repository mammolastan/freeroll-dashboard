import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ChangeActor, ChangeEntry, recordChanges } from '@/lib/services/change-log';
import { ServiceError } from '@/lib/services/errors';

/**
 * Saving a league's seasons (competition_periods). The admin Seasons page, the
 * New Season button in tournament entry and the league assistant all save
 * through here, and every change lands in the league change log (kind "season",
 * target the season id; reordering is one "season_order" entry).
 *
 * A game is in a season only through game_periods, which is filled when the game
 * is created: the form ticks every active season whose dates contain the game's
 * date. Changing a season's dates later never moves games in or out of it.
 */

export const SEASON_KIND = 'season';
export const SEASON_ORDER_KIND = 'season_order';

/** What the admin page sends. Undefined means "leave as it is". Dates are YYYY-MM-DD. */
export interface SeasonInput {
  name?: string;
  period_type?: string;
  start_date?: string;
  end_date?: string;
  is_active?: boolean | string;
}

const SELECT = {
  id: true,
  name: true,
  period_type: true,
  start_date: true,
  end_date: true,
  is_active: true,
  display_order: true,
} as const;
export type SeasonRow = Prisma.competition_periodsGetPayload<{ select: typeof SELECT }>;

/** Stored dates have no time, so the UTC day is the real day. */
export const seasonDay = (date: Date) => date.toISOString().slice(0, 10);

/** A season as the change log keeps it. */
export function seasonSnapshot(season: Pick<SeasonRow, 'name' | 'period_type' | 'start_date' | 'end_date' | 'is_active'>) {
  return {
    name: season.name,
    type: season.period_type,
    startDate: seasonDay(season.start_date),
    endDate: seasonDay(season.end_date),
    active: season.is_active,
  };
}
export type SeasonSnapshot = ReturnType<typeof seasonSnapshot>;

/** Newer seasons sort higher, as the admin page has always done it. */
const displayOrderOf = (startDate: string) => {
  const date = new Date(startDate);
  return date.getFullYear() * 100 + (date.getMonth() + 1);
};

const isTrue = (value: SeasonInput['is_active']) => value === true || value === 'true';

interface NewSeason {
  name: string;
  period_type: string;
  start_date: string;
  end_date: string;
  is_active?: boolean | string;
}

/** Creates one or more seasons at once, all or nothing. */
export async function createSeasons(leagueId: number, seasons: NewSeason[], actor: ChangeActor) {
  for (const season of seasons) {
    if (!season.name || !season.period_type || !season.start_date || !season.end_date) {
      throw new ServiceError('Missing required fields: name, period_type, start_date, end_date');
    }
  }
  return prisma.$transaction(async (tx) => {
    const created: SeasonRow[] = [];
    for (const { name, period_type, start_date, end_date, is_active = true } of seasons) {
      created.push(
        await tx.competition_periods.create({
          data: {
            league_id: leagueId,
            name,
            period_type,
            start_date: new Date(start_date),
            end_date: new Date(end_date),
            is_active: isTrue(is_active),
            display_order: displayOrderOf(start_date),
          },
          select: SELECT,
        })
      );
    }
    const changeId = await recordChanges(
      tx,
      leagueId,
      actor,
      created.map((season) => ({ kind: SEASON_KIND, target: String(season.id), before: null, after: seasonSnapshot(season) }))
    );
    return { created, changeId };
  });
}

export async function createSeason(leagueId: number, season: NewSeason, actor: ChangeActor) {
  const { created } = await createSeasons(leagueId, [season], actor);
  return created[0];
}

/** The league a season belongs to, for the admin routes' role check. */
export async function seasonLeague(seasonId: number): Promise<number | null> {
  const row = await prisma.competition_periods.findUnique({ where: { id: seasonId }, select: { league_id: true } });
  return row?.league_id ?? null;
}

export async function updateSeason(leagueId: number, seasonId: number, input: SeasonInput, actor: ChangeActor) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.competition_periods.findFirst({
      where: { id: seasonId, league_id: leagueId },
      select: SELECT,
    });
    if (!existing) throw new ServiceError('Competition period not found', 404);

    const data: Prisma.competition_periodsUpdateInput = { modified: new Date() };
    if (input.name !== undefined) data.name = input.name;
    if (input.period_type !== undefined) data.period_type = input.period_type;
    if (input.start_date !== undefined) {
      data.start_date = new Date(input.start_date);
      data.display_order = displayOrderOf(input.start_date);
    }
    if (input.end_date !== undefined) data.end_date = new Date(input.end_date);
    if (input.is_active !== undefined) data.is_active = isTrue(input.is_active);

    const season = await tx.competition_periods.update({ where: { id: seasonId }, data, select: SELECT });
    const before = seasonSnapshot(existing);
    const after = seasonSnapshot(season);
    const changes: ChangeEntry[] =
      JSON.stringify(before) === JSON.stringify(after)
        ? []
        : [{ kind: SEASON_KIND, target: String(seasonId), before, after }];
    const changeId = await recordChanges(tx, leagueId, actor, changes);
    return { season, changeId };
  });
}

/** Deletes a season; its games stay, but are no longer in it. */
export async function deleteSeason(leagueId: number, seasonId: number, actor: ChangeActor) {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.competition_periods.findFirst({
      where: { id: seasonId, league_id: leagueId },
      select: SELECT,
    });
    if (!existing) throw new ServiceError('Competition period not found', 404);
    await tx.competition_periods.delete({ where: { id: seasonId } });
    await recordChanges(tx, leagueId, actor, [
      { kind: SEASON_KIND, target: String(seasonId), before: seasonSnapshot(existing), after: null },
    ]);
  });
}

/** The admin page's drag and drop. Every season must belong to the same league. */
export async function reorderSeasons(
  updates: { id: number; display_order: number }[],
  canEdit: (leagueId: number) => Promise<boolean>,
  actor: Omit<ChangeActor, 'changeId'>
) {
  const ids = updates.map((update) => update.id);
  const periods = await prisma.competition_periods.findMany({
    where: { id: { in: ids } },
    select: { id: true, league_id: true, name: true, display_order: true },
  });
  if (periods.length !== ids.length) throw new ServiceError('One or more competition periods not found', 404);
  const leagueIds = [...new Set(periods.map((p) => p.league_id))];
  if (leagueIds.length !== 1) throw new ServiceError('All periods must belong to the same league');
  const leagueId = leagueIds[0];
  if (!(await canEdit(leagueId))) throw new ServiceError('Forbidden', 403);

  const byId = new Map(periods.map((p) => [p.id, p]));
  const order = (orderOf: (id: number) => number) =>
    [...ids].sort((a, b) => orderOf(b) - orderOf(a)).map((id) => byId.get(id)!.name);
  const newOrder = new Map(updates.map((u) => [u.id, u.display_order]));
  const before = order((id) => byId.get(id)!.display_order);
  const after = order((id) => newOrder.get(id)!);

  await prisma.$transaction(async (tx) => {
    for (const update of updates) {
      await tx.competition_periods.update({
        where: { id: update.id },
        data: { display_order: update.display_order, modified: new Date() },
      });
    }
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      await recordChanges(tx, leagueId, actor, [{ kind: SEASON_ORDER_KIND, target: 'seasons', before, after }]);
    }
  });
}
