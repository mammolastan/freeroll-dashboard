import { getLeagueConfig } from '@/lib/league-config';
import { mergeBonusTriggers } from '@/lib/bonus-triggers';
import { availableToLeague, resolveNewGameBlindSchedule } from '@/lib/blind-schedules';
import { badgesForLeague } from '@/lib/league-badges';
import type { McpLeague } from '@/lib/mcp/config';
import { prisma } from '@/lib/prisma';

/**
 * The parts of a league's setup that have their own tables. Every query is
 * limited to one league and names its fields, so nothing private slips in when a
 * column is added. Nothing here may read players, results or awards.
 */

const PAGE_SIZE = 50;

/** One page of a list, with what the assistant needs to ask for the next one. */
function page<T>(items: T[], total: number, offset: number) {
  const end = offset + items.length;
  return { total, items, ...(items.length > 0 && end < total && { nextOffset: end }) };
}

const providedBy = (isSystem: boolean) => (isSystem ? 'Open Bar League' : 'this league');

/** Season dates are stored without a time, so the UTC day is the real day. */
const day = (date: Date) => date.toISOString().slice(0, 10);

/** Address and notes are left out: they can hold a home address or a phone number. */
export async function listVenues(league: McpLeague, offset: number) {
  const where = { league_id: league.id };
  const [total, rows] = await Promise.all([
    prisma.venues.count({ where }),
    prisma.venues.findMany({
      where,
      select: { id: true, name: true, is_active: true },
      orderBy: [{ is_active: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: PAGE_SIZE,
    }),
  ]);
  return page(
    rows.map((row) => ({ id: row.id, name: row.name, active: row.is_active })),
    total,
    offset
  );
}

export async function listSeasons(league: McpLeague, offset: number) {
  const where = { league_id: league.id };
  const [total, rows] = await Promise.all([
    prisma.competition_periods.count({ where }),
    prisma.competition_periods.findMany({
      where,
      select: {
        id: true,
        name: true,
        period_type: true,
        start_date: true,
        end_date: true,
        is_active: true,
      },
      orderBy: [{ is_active: 'desc' }, { start_date: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: PAGE_SIZE,
    }),
  ]);
  return page(
    rows.map((row) => ({
      id: row.id,
      name: row.name,
      type: row.period_type,
      startDate: day(row.start_date),
      endDate: day(row.end_date),
      active: row.is_active,
    })),
    total,
    offset
  );
}

/** Levels are long, so schedules come in smaller pages than the other lists. */
const SCHEDULES_PER_PAGE = 10;

function readLevels(json: string) {
  try {
    const levels: unknown = JSON.parse(json);
    if (!Array.isArray(levels)) return null;
    return levels.map((level) => ({
      level: level.level,
      minutes: level.duration,
      ...(level.isbreak
        ? { break: true }
        : { smallBlind: level.smallBlind, bigBlind: level.bigBlind, ante: level.ante || 0 }),
    }));
  } catch {
    return null;
  }
}

export async function listBlindSchedules(league: McpLeague, offset: number) {
  const where = availableToLeague(league.id);
  const config = await getLeagueConfig(league.id);
  const [total, rows, defaultId] = await Promise.all([
    prisma.blindSchedule.count({ where }),
    prisma.blindSchedule.findMany({
      where,
      select: {
        id: true,
        league_id: true,
        name: true,
        description: true,
        levels: true,
        self_checkin_cutoff_level: true,
      },
      orderBy: { id: 'asc' },
      skip: offset,
      take: SCHEDULES_PER_PAGE,
    }),
    resolveNewGameBlindSchedule(league.id, [config.gameDefaults.defaultBlindScheduleId]),
  ]);
  return page(
    rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      providedBy: providedBy(row.league_id === null),
      usedForNewGames: String(row.id) === defaultId,
      selfCheckInClosesAfterLevel: row.self_checkin_cutoff_level,
      levels: readLevels(row.levels),
    })),
    total,
    offset
  );
}

export async function listBonusTriggers(league: McpLeague, offset: number) {
  const [config, rows] = await Promise.all([
    getLeagueConfig(league.id),
    prisma.bonus_trigger_types.findMany({
      where: { OR: [{ league_id: league.id }, { league_id: null }] },
      select: {
        id: true,
        league_id: true,
        name: true,
        points: true,
        description: true,
        is_active: true,
      },
    }),
  ]);
  const triggers = mergeBonusTriggers(rows, league.id).map(({ trigger }) => ({
    id: trigger.id,
    name: trigger.name,
    points: trigger.points,
    description: trigger.description,
    active: trigger.is_active,
    providedBy: providedBy(trigger.league_id === null),
    // Giving a system trigger fails until the league has saved its own copy
    // (app/api/tournament-drafts/[id]/triggers/route.ts)
    ...(trigger.league_id === null && {
      note: 'Cannot be given to players until the league opens and saves it once on the Bonus Triggers page.',
    }),
  }));
  return {
    bonusTriggersEnabled: config.bonusPointsEnabled,
    ...page(triggers.slice(offset, offset + PAGE_SIZE), triggers.length, offset),
  };
}

/** The badges themselves. Never who earned one, nor how many players did. */
export async function listBadges(league: McpLeague, offset: number) {
  const where = badgesForLeague(league.id);
  const [total, rows] = await Promise.all([
    prisma.badge.count({ where }),
    prisma.badge.findMany({
      where,
      select: {
        short_description: true,
        long_description: true,
        criteria: true,
        category: true,
        league: true,
      },
      orderBy: [{ short_description: 'asc' }, { badge_id: 'asc' }],
      skip: offset,
      take: PAGE_SIZE,
    }),
  ]);
  return page(
    rows.map((row) => ({
      name: row.short_description,
      description: row.long_description,
      howToEarn: row.criteria,
      category: row.category,
      providedBy: providedBy(row.league === 0),
    })),
    total,
    offset
  );
}
