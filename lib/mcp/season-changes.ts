import { z } from 'zod';
import { getLeagueConfig } from '@/lib/league-config';
import { ChangeContext, ChangeRefusedError, registerChangeKind } from '@/lib/mcp/changes';
import { LIMITS, todayIn } from '@/lib/mcp/hygiene';
import {
  assistantActor,
  ChangeInputError,
  ownerDoesItInAdminPages,
  plural,
  refusedIfRulesSayNo,
  RISK_TEXT,
  waitForOwner,
} from '@/lib/mcp/setup-changes';
import { nextCurrentSeason, SeasonDates } from '@/lib/next-season';
import { prisma } from '@/lib/prisma';
import { createSeasons, seasonDay, seasonSnapshot, updateSeason } from '@/lib/services/seasons';

/**
 * Seasons through the assistant. Creating a season, the next seasons, and
 * editing a season's name or dates or making it active again are medium risk.
 * Making a season inactive or deleting it is high risk (design doc), and so is a
 * date change that would leave games tagged with the season outside its dates,
 * because fixing that means moving season tags: steps for the owner.
 *
 * The admin page lets seasons of one type overlap; the assistant doesn't, since
 * a game played in the overlap counts in both (the cleanup report flags it).
 */

export const SEASON_CHANGE_KIND = 'season';
export const NEXT_SEASONS_KIND = 'next_seasons';

const DATE = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((text) => !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text), 'Not a real date');

export const seasonChangeInput = z.object({
  action: z.enum(['create', 'edit', 'delete']).describe('create a season, edit one (including active or inactive), or delete one.'),
  seasonId: z.int().positive().optional().describe('For edit and delete: the id from list_seasons.'),
  name: z.string().trim().min(1).max(100).optional().describe('The season name, e.g. "Q1 2027". Required for create.'),
  type: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .optional()
    .describe('For create: the season type, e.g. quarterly or monthly, as list_seasons shows. Seasons of one type are ranked as one group.'),
  startDate: DATE.optional().describe('First day, YYYY-MM-DD. Required for create.'),
  endDate: DATE.optional().describe('Last day, YYYY-MM-DD. Required for create.'),
  active: z.boolean().optional().describe('Whether the season shows on the rankings pages and is offered for new games.'),
});
export type SeasonChangeInput = z.infer<typeof seasonChangeInput>;

interface Candidate {
  name: string;
  type: string;
  startDate: string;
  endDate: string;
  active: boolean;
}

type SeasonPayload =
  | { action: 'create'; season: Candidate }
  | { action: 'edit'; seasonId: number; fields: { name?: string; startDate?: string; endDate?: string; active?: true } };

type NextPayload = { seasons: Omit<Candidate, 'active'>[] };

const SEASONS_PAGE_STEPS = {
  deactivate: (name: string) => [
    `Find "${name}" under the active seasons and switch its toggle off. It moves to "Inactive Seasons".`,
  ],
};

// ---------------------------------------------------------------- reading

async function leagueSeasons(leagueId: number, type?: string) {
  const rows = await prisma.competition_periods.findMany({
    where: { league_id: leagueId, ...(type !== undefined && { period_type: type }) },
    select: { id: true, name: true, period_type: true, start_date: true, end_date: true, is_active: true },
    orderBy: [{ start_date: 'asc' }, { id: 'asc' }],
  });
  return rows.map((row) => ({ id: row.id, ...seasonSnapshot(row) }));
}
type Season = Awaited<ReturnType<typeof leagueSeasons>>[number];

/** The dates of the games tagged with the season. */
async function taggedGames(seasonId: number) {
  const { _count, _min, _max } = await prisma.games.aggregate({
    where: { game_periods: { some: { period_id: seasonId } } },
    _count: { _all: true },
    _min: { date: true },
    _max: { date: true },
  });
  return {
    count: _count._all,
    first: _min.date ? seasonDay(_min.date) : null,
    last: _max.date ? seasonDay(_max.date) : null,
  };
}

/** League games in the dates that are not in the season (none for a new one). */
function gamesNotInSeason(leagueId: number, startDate: string, endDate: string, seasonId?: number) {
  return prisma.games.count({
    where: {
      league_id: leagueId,
      date: { gte: new Date(`${startDate}T00:00:00Z`), lte: new Date(`${endDate}T00:00:00Z`) },
      ...(seasonId !== undefined && { game_periods: { none: { period_id: seasonId } } }),
    },
  });
}

/** Why the season can't be saved like this, if it can't: a name clash, or an overlap. */
function clashes(candidate: Candidate, sameType: Season[], exceptId?: number): string[] {
  const others = sameType.filter((s) => s.id !== exceptId && s.type === candidate.type);
  const problems: string[] = [];
  const twin = others.find((s) => s.name.toLowerCase() === candidate.name.toLowerCase());
  if (twin) problems.push(`There is already a ${candidate.type} season named "${twin.name}" (${twin.startDate} to ${twin.endDate}).`);
  if (candidate.active) {
    for (const s of others.filter((s) => s.active)) {
      if (s.startDate <= candidate.endDate && candidate.startDate <= s.endDate) {
        problems.push(
          `It would overlap the active ${candidate.type} season "${s.name}" (${s.startDate} to ${s.endDate}); games in the overlap would count in both.`
        );
      }
    }
  }
  return problems;
}

const dateRange = (s: { startDate: string; endDate: string }) => `${s.startDate} to ${s.endDate}`;

const JOINING =
  'New games dated in it are added to it automatically when they are created (the new-game form ticks every active season whose dates contain the game date).';

// ---------------------------------------------------------------- propose_season_change

async function readSeason(leagueId: number, seasonId: number | undefined) {
  if (seasonId === undefined) throw new ChangeInputError('Not proposed. Give the seasonId from list_seasons.');
  const row = await prisma.competition_periods.findFirst({
    where: { id: seasonId, league_id: leagueId },
    select: { id: true, name: true, period_type: true, start_date: true, end_date: true, is_active: true },
  });
  if (!row) throw new ChangeInputError('Not proposed. This league has no season with that id. Call list_seasons.');
  return { id: row.id, ...seasonSnapshot(row) };
}

export async function proposeSeasonChange(context: ChangeContext, input: SeasonChangeInput) {
  const { league } = context;

  if (input.action === 'delete') {
    const season = await readSeason(league.id, input.seasonId);
    return ownerDoesItInAdminPages(league, 'seasons', {
      why: 'Seasons are not deleted on Open Bar League; a season that is no longer wanted is made inactive. That is high risk, so the owner does it on the admin page.',
      expectedEffect: `"${season.name}" disappears from the rankings pages and is no longer offered for new games. Its games and points stay.`,
      steps: SEASONS_PAGE_STEPS.deactivate(season.name),
    });
  }

  if (input.action === 'create') {
    if (input.seasonId !== undefined) throw new ChangeInputError('Not proposed. Leave out seasonId to create a season.');
    const { name, type, startDate, endDate } = input;
    if (!name || !type || !startDate || !endDate) {
      throw new ChangeInputError('Not proposed. A new season needs a name, type, startDate and endDate.');
    }
    if (startDate > endDate) throw new ChangeInputError('Not proposed. The season ends before it starts.');
    const candidate: Candidate = { name, type, startDate, endDate, active: input.active ?? true };
    const all = await leagueSeasons(league.id);
    const problems = clashes(candidate, all);
    if (problems.length) throw new ChangeInputError(`Not proposed. ${problems.join(' ')}`);

    const newType = !all.some((s) => s.type === type);
    const played = await gamesNotInSeason(league.id, startDate, endDate);
    const notes = [
      candidate.active ? JOINING : 'It is inactive, so it is not shown on the rankings pages or offered for new games.',
      played > 0 &&
        `${plural(played, 'game')} already played in these dates will not be added to it; that is done per game on the Tournaments page.`,
      newType &&
        `There is no ${type} season yet: the rankings pages will show it as a new group. The types in use are: ${[...new Set(all.map((s) => s.type))].join(', ') || 'none'}.`,
    ].filter(Boolean) as string[];
    return waitForOwner(context, SEASON_CHANGE_KIND, { action: 'create', season: candidate } satisfies SeasonPayload, 'medium', {
      summary: [`Create the ${type} season "${name}", ${dateRange(candidate)}${candidate.active ? '' : ', inactive'}.`, ...notes, RISK_TEXT.medium].join(' '),
      before: null,
      after: candidate,
      affects: 'The rankings pages and the seasons offered when a game is created.',
      risk: 'medium',
    });
  }

  // edit
  const season = await readSeason(league.id, input.seasonId);
  if (input.type !== undefined && input.type !== season.type) {
    throw new ChangeInputError("Not proposed. A season's type is changed on the Seasons page (Edit season), not in the chat.");
  }
  if (input.active === false && season.active) {
    return ownerDoesItInAdminPages(league, 'seasons', {
      why: 'Making a season inactive is high risk, so the owner does it on the admin page.',
      expectedEffect: `"${season.name}" disappears from the rankings pages and is no longer offered for new games. Its games and points stay.`,
      steps: SEASONS_PAGE_STEPS.deactivate(season.name),
    });
  }

  const after: Candidate = {
    name: input.name ?? season.name,
    type: season.type,
    startDate: input.startDate ?? season.startDate,
    endDate: input.endDate ?? season.endDate,
    active: input.active === true ? true : season.active,
  };
  const fields: Extract<SeasonPayload, { action: 'edit' }>['fields'] = {
    ...(after.name !== season.name && { name: after.name }),
    ...(after.startDate !== season.startDate && { startDate: after.startDate }),
    ...(after.endDate !== season.endDate && { endDate: after.endDate }),
    ...(after.active && !season.active && { active: true as const }),
  };
  if (Object.keys(fields).length === 0) {
    throw new ChangeInputError(`Nothing would change: "${season.name}" already has these values.`);
  }
  if (after.startDate > after.endDate) throw new ChangeInputError('Not proposed. The season would end before it starts.');
  const problems = clashes(after, await leagueSeasons(league.id, season.type), season.id);
  if (problems.length) throw new ChangeInputError(`Not proposed. ${problems.join(' ')}`);

  const datesChange = fields.startDate !== undefined || fields.endDate !== undefined;
  const tagged = await taggedGames(season.id);
  if (datesChange && tagged.count > 0 && (tagged.first! < after.startDate || tagged.last! > after.endDate)) {
    return ownerDoesItInAdminPages(league, 'seasons', {
      why: `${plural(tagged.count, 'game is', 'games are')} in "${season.name}", played from ${tagged.first} to ${tagged.last}, and some of them would fall outside the new dates. Their season tags would have to be moved, which is high risk, so the owner does it on the admin pages.`,
      expectedEffect: `"${season.name}" runs ${dateRange(after)}. Games outside those dates stay in the season until they are moved on the Tournaments page; until then they count in its ranking.`,
      steps: [
        `Click "Edit season" next to "${season.name}", set the dates to ${dateRange(after)} and save.`,
        `On the Tournaments page, open each game played outside those dates and tick the right season instead of "${season.name}".`,
      ],
    });
  }

  const changes = [
    fields.name !== undefined && { label: 'Name', before: `"${season.name}"`, after: `"${after.name}"` },
    datesChange && { label: 'Dates', before: dateRange(season), after: dateRange(after) },
    fields.active && { label: 'Active', before: 'No', after: 'Yes' },
  ].filter(Boolean) as { label: string; before: string; after: string }[];

  const untagged = datesChange || fields.active ? await gamesNotInSeason(league.id, after.startDate, after.endDate, season.id) : 0;
  const affects = [
    fields.name !== undefined && 'The new name shows on the rankings pages and on its games.',
    datesChange && `Changing the dates moves no game in or out of the season: the ${plural(tagged.count, 'game')} in it stay${tagged.count === 1 ? 's' : ''}. ${JOINING}`,
    fields.active && `It shows on the rankings pages again and is offered for new games.`,
    untagged > 0 &&
      `${plural(untagged, 'game')} played in its dates ${untagged === 1 ? 'is' : 'are'} not in it and will not be added; that is done per game on the Tournaments page.`,
  ].filter(Boolean) as string[];

  return waitForOwner(context, SEASON_CHANGE_KIND, { action: 'edit', seasonId: season.id, fields } satisfies SeasonPayload, 'medium', {
    summary: [
      `Change the ${season.type} season "${season.name}":`,
      changes.map((c) => `${c.label} from ${c.before} to ${c.after}`).join('; ') + '.',
      ...affects,
      RISK_TEXT.medium,
    ].join(' '),
    changes,
    affects: affects.join(' '),
    risk: 'medium',
  });
}

registerChangeKind<SeasonPayload>(SEASON_CHANGE_KIND, {
  async currentValues({ league }, payload) {
    if (payload.action === 'create') return { sameType: await leagueSeasons(league.id, payload.season.type) };
    const season = await prisma.competition_periods.findFirst({
      where: { id: payload.seasonId, league_id: league.id },
      select: { period_type: true },
    });
    if (!season) return { season: null };
    return {
      sameType: await leagueSeasons(league.id, season.period_type),
      tagged: await taggedGames(payload.seasonId),
    };
  },

  async apply(context, payload, changeId) {
    const actor = assistantActor(context, changeId);
    if (payload.action === 'create') {
      const { season } = payload;
      const { created } = await refusedIfRulesSayNo(() =>
        createSeasons(
          context.league.id,
          [{ name: season.name, period_type: season.type, start_date: season.startDate, end_date: season.endDate, is_active: season.active }],
          actor
        )
      );
      return {
        created: created.map((row) => ({ id: row.id, ...seasonSnapshot(row) })),
        nextStep: 'Tell the owner the season was created. The change is in the league change log (list_recent_changes).',
      };
    }
    const { fields } = payload;
    if ((fields as { active?: boolean }).active === false) {
      throw new ChangeRefusedError('Making a season inactive is done on the admin page.');
    }
    const { season } = await refusedIfRulesSayNo(() =>
      updateSeason(
        context.league.id,
        payload.seasonId,
        { name: fields.name, start_date: fields.startDate, end_date: fields.endDate, is_active: fields.active },
        actor
      )
    );
    return {
      changed: { id: season.id, ...seasonSnapshot(season) },
      nextStep: 'Tell the owner what changed. The change is in the league change log (list_recent_changes).',
    };
  },
});

// ---------------------------------------------------------------- propose_next_seasons

/**
 * The next season of each type the league uses, or of one type: following on
 * from the season running today (or the last one that ended), with matching
 * name and dates. One pending change for all of them.
 */
export async function proposeNextSeasons(context: ChangeContext, type?: string) {
  const { league } = context;
  const [all, config] = await Promise.all([leagueSeasons(league.id), getLeagueConfig(league.id)]);
  const today = seasonDay(todayIn(config.timezone));
  const recent = seasonDay(new Date(Date.parse(`${today}T00:00:00Z`) - LIMITS.typeInUseDays * 86_400_000));

  const types = [...new Set(all.map((s) => s.type))].sort();
  let wanted: string[];
  if (type !== undefined) {
    if (!types.includes(type)) {
      throw new ChangeInputError(
        `Not proposed. The league has no ${type} seasons. Its season types are: ${types.join(', ') || 'none'}. For a new type, use propose_season_change.`
      );
    }
    wanted = [type];
  } else {
    // In use: an active season of the type is running, coming, or ended lately
    wanted = types.filter((t) => all.some((s) => s.type === t && s.active && s.endDate >= recent));
    if (wanted.length === 0) {
      throw new ChangeInputError(
        `Not proposed. No type of season is in use: no active season has ended in the last ${LIMITS.typeInUseDays} days. Give a type to continue one anyway (${types.join(', ') || 'none'}), or create a season with propose_season_change.`
      );
    }
  }

  const proposed: (SeasonDates & { type: string; previous: string })[] = [];
  const skipped: { type: string; reason: string }[] = [];
  for (const t of wanted) {
    const ofType = all.filter((s) => s.type === t);
    const started = ofType.filter((s) => s.startDate <= today);
    if (started.length === 0) {
      const coming = ofType[0];
      skipped.push({ type: t, reason: `"${coming.name}" (${dateRange(coming)}) has not started yet, so the next one is not needed now.` });
      continue;
    }
    const base = started.reduce((a, b) => (b.endDate > a.endDate || (b.endDate === a.endDate && b.id > a.id) ? b : a));
    const later = ofType.filter((s) => s.startDate > base.endDate);
    if (later.length) {
      skipped.push({
        type: t,
        reason: `The next ${t} season already exists: ${later.map((s) => `"${s.name}" (${dateRange(s)})`).join(', ')}.`,
      });
      continue;
    }
    const next = nextCurrentSeason(base, today);
    if (!next.ok) {
      skipped.push({ type: t, reason: next.reason });
      continue;
    }
    const problems = clashes({ ...next.season, type: t, active: true }, ofType);
    if (problems.length) {
      skipped.push({ type: t, reason: problems.join(' ') });
      continue;
    }
    proposed.push({ ...next.season, type: t, previous: base.name });
  }

  if (proposed.length === 0) {
    throw new ChangeInputError(`Nothing to propose. ${skipped.map((s) => `${s.type}: ${s.reason}`).join(' ')}`);
  }

  const startsInPast = proposed.filter((s) => s.startDate < today);
  const listed = proposed.map((s) => `"${s.name}" (${s.type}, ${dateRange(s)})`).join('; ');
  const notes = [
    `Each follows on from ${proposed.map((s) => `"${s.previous}"`).join(', ')}, and is active.`,
    JOINING,
    startsInPast.length > 0 &&
      `${startsInPast.map((s) => `"${s.name}"`).join(', ')} started before today: games already played are not added; that is done per game on the Tournaments page.`,
  ].filter(Boolean) as string[];

  const payload: NextPayload = {
    seasons: proposed.map(({ name, type: t, startDate, endDate }) => ({ name, type: t, startDate, endDate })),
  };
  return waitForOwner(context, NEXT_SEASONS_KIND, payload, 'medium', {
    summary: [`Create ${plural(proposed.length, 'season')} for ${league.name}: ${listed}.`, ...notes, RISK_TEXT.medium].join(' '),
    seasons: proposed.map(({ name, type: t, startDate, endDate, previous }) => ({ name, type: t, startDate, endDate, followsOn: previous })),
    ...(skipped.length && { notProposed: skipped }),
    affects: 'The rankings pages and the seasons offered when a game is created.',
    risk: 'medium',
  });
}

registerChangeKind<NextPayload>(NEXT_SEASONS_KIND, {
  async currentValues({ league }, { seasons }) {
    const types = [...new Set(seasons.map((s) => s.type))];
    return Promise.all(types.map((t) => leagueSeasons(league.id, t)));
  },

  async apply(context, { seasons }, changeId) {
    const { created } = await refusedIfRulesSayNo(() =>
      createSeasons(
        context.league.id,
        seasons.map((s) => ({ name: s.name, period_type: s.type, start_date: s.startDate, end_date: s.endDate, is_active: true })),
        assistantActor(context, changeId)
      )
    );
    return {
      created: created.map((row) => ({ id: row.id, ...seasonSnapshot(row) })),
      nextStep: 'Tell the owner which seasons were created. The change is in the league change log (list_recent_changes).',
    };
  },
});
