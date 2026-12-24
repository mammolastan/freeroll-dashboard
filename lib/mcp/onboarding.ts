import { z } from 'zod';
import { describeAdminPages } from '@/lib/mcp/admin-pages';
import type { ChangeContext } from '@/lib/mcp/changes';
import type { McpLeague } from '@/lib/mcp/config';
import { todayIn } from '@/lib/mcp/hygiene';
import { readLeagueSettings } from '@/lib/mcp/league-settings';
import { hasFinalizedGames, valueText } from '@/lib/mcp/setting-changes';
import { ChangeInputError } from '@/lib/mcp/setup-changes';
import { availableToLeague } from '@/lib/blind-schedules';
import { prisma } from '@/lib/prisma';
import {
  ONBOARDING_SECTIONS,
  OnboardingSection,
  readOnboarding,
  saveOnboarding,
  SECTION_ANSWERS,
} from '@/lib/services/onboarding';
import { AdminPage, settingValue, WORKING_SETTINGS } from '@/types/settings-catalog';

/**
 * The first setup of a league as an interview. The server knows the sections,
 * their questions and which are finished, so it works the same in any assistant
 * and can go on in a new chat. The answers are saved with the normal propose and
 * apply tools; only the progress is saved here.
 */

interface Section {
  title: string;
  questions: string[];
  /** Settings the answers fill: keys of the settings catalog. */
  settings: string[];
  /** Tools for the answers, besides propose_setting_change for the settings. */
  tools: string[];
  /** What to tell the owner, or to watch for. */
  goodToKnow: string[];
  /** Why there is no standard answer, for the sections that need the owner's own. */
  noDefaults?: string;
  ifSkipped: string;
  /** Every page where the owner can change these answers later. */
  pages: AdminPage[];
}

const SECTIONS: Record<OnboardingSection, Section> = {
  basics: {
    title: 'Basics',
    questions: ['Is the league name right, as players should see it?', 'Which time zone do you play in?'],
    settings: ['leagueName', 'timezone'],
    tools: [],
    goodToKnow: ['The web address of the league does not change with its name.'],
    ifSkipped: 'The league keeps its current name and time zone.',
    pages: ['settings'],
  },
  venues: {
    title: 'Venues',
    questions: ['Which bars or other places do you run games at?', 'What is the address of each?'],
    settings: [],
    tools: ['list_venues', 'propose_venue_change'],
    goodToKnow: [
      'Propose one venue at a time; several proposals can wait for one yes after the owner saw each summary.',
      'A venue name can be used only once on the whole site. If it is taken, add the neighborhood or city.',
      'The map location only gives the TV screen its weather. Leave it out unless the owner gives it or asks for the weather; never guess it.',
    ],
    noDefaults: 'Every league plays at its own places, so there is no standard answer.',
    ifSkipped: 'No game can be finalized without a venue.',
    pages: ['venues'],
  },
  game_format: {
    title: 'Game format',
    questions: [
      'How long are your blind levels, and do you take breaks?',
      'Which blind schedule should new games start with?',
      'Does every player get points just for playing? How many?',
    ],
    settings: ['gameDefaults.defaultBlindScheduleId', 'gameDefaults.defaultStartPoints'],
    tools: ['list_blind_schedules', 'propose_blind_schedule_change'],
    goodToKnow: [
      'Look at list_blind_schedules first: one of the schedules Open Bar League provides may fit. Only create a new one if none does.',
      'A new schedule has to be applied before it can be chosen for new games.',
    ],
    ifSkipped: 'New games start with the Standard blind schedule and no points just for playing.',
    pages: ['game-defaults', 'blind-schedules'],
  },
  scoring: {
    title: 'Scoring',
    questions: ['How many points does each finishing place earn?', 'What does everyone else get?'],
    settings: ['scoringSystem.rules', 'scoringSystem.defaultPoints'],
    tools: [],
    goodToKnow: [
      'Until the first game is finalized you can propose the scoring here. After that the owner changes it on the Scoring page.',
      'Points just for playing (game format) are added on top of these.',
    ],
    ifSkipped: 'The standard table is used: 10, 7, 6, 5, 4, 3, 2 and 1 for the top 8, and 0 for everyone else.',
    pages: ['scoring'],
  },
  seasons: {
    title: 'Seasons',
    questions: [
      'Do you crown champions each month, each quarter, or over other dates?',
      'When does the first season start, and when does it end?',
    ],
    settings: [],
    tools: ['list_seasons', 'propose_season_change'],
    goodToKnow: [
      'For the first seasons use propose_season_change; propose_next_seasons needs an earlier one to follow.',
      'Use the types monthly and quarterly for those, and one type name for each other kind of ranking. Each type has its own rankings.',
      'Create a season before its first game: a game joins a season when the game is created.',
      'A league can have both, for example monthly and quarterly champions.',
    ],
    noDefaults: 'The dates are the league’s own, so there is no standard answer.',
    ifSkipped: 'Games count in no rankings until there is a season.',
    pages: ['seasons'],
  },
  check_in_and_chat: {
    title: 'Check-in and chat',
    questions: [
      'Can players check themselves in on their phone, or does the tournament director add everyone?',
      'Should new games have chat on?',
    ],
    settings: ['gameDefaults.allowSelfCheckIn', 'gameDefaults.allowChat'],
    tools: [],
    goodToKnow: ['The director can change both for a single game.'],
    ifSkipped: 'New games start with self check-in and chat on.',
    pages: ['game-defaults'],
  },
  extras: {
    title: 'Extras',
    questions: ['Do you give bonus points for special hands or events? Which, and how many?', 'Do you want to show badges?'],
    settings: ['bonusPointsEnabled', 'badgesEnabled'],
    tools: ['list_bonus_triggers', 'propose_bonus_trigger_change', 'list_badges'],
    goodToKnow: ['Bonus triggers have to be switched on (bonusPointsEnabled) before directors can give them.'],
    ifSkipped: 'Bonus points stay off and badges are shown.',
    pages: ['bonus-triggers', 'badges'],
  },
  branding_and_screens: {
    title: 'Branding and screens',
    questions: [
      'Do you have a logo and colors?',
      'Do you put a TV screen up at the venue? Should it also show your other active games and recent badges?',
    ],
    settings: [
      'branding.themeId',
      'pwa.shortName',
      'pwa.themeColor',
      'pwa.backgroundColor',
      'pwa.logoUrl',
      'leagueImageUrl',
      'tvScreenSettings.slideRotationSeconds',
      'tvScreenSettings.featuredModules.otherActiveGames',
      'tvScreenSettings.featuredModules.recentBadges',
    ],
    tools: [],
    goodToKnow: ['The app icon and the league image are pictures, so the owner uploads them on the Identity page.'],
    ifSkipped: 'The league uses the standard look.',
    pages: ['branding', 'settings', 'tv-screen-layout'],
  },
};

const ANSWERED = ['done', 'defaults', 'skipped'];

export const onboardingStatusInput = z.object({
  section: z
    .enum(ONBOARDING_SECTIONS)
    .optional()
    .describe('Get the questions of this section. Leave out for the next one that is still open.'),
});

export const onboardingAnswerInput = z.object({
  section: z.enum(ONBOARDING_SECTIONS),
  answer: z
    .enum(SECTION_ANSWERS)
    .describe(
      'done: its changes are applied, or the owner is happy as it is. defaults: the owner wants the standard settings. skipped: the owner wants to do it later. open: the owner wants to go through it again.'
    ),
});

const day = (date: Date) => date.toISOString().slice(0, 10);

/** Everything the status is worked out from. Names only: no addresses, no players. */
async function readSetup(league: McpLeague) {
  const settings = await readLeagueSettings(league);
  const today = todayIn(settings.timezone);
  const [answers, hasGames, venues, seasons, ownSchedules, ownTriggers, schedules] = await Promise.all([
    readOnboarding(league.id),
    hasFinalizedGames(league.id),
    prisma.venues.count({ where: { league_id: league.id, is_active: true } }),
    prisma.competition_periods.findMany({
      where: { league_id: league.id, is_active: true, end_date: { gte: today } },
      select: { name: true, period_type: true, start_date: true, end_date: true },
      orderBy: [{ start_date: 'asc' }, { id: 'asc' }],
    }),
    prisma.blindSchedule.count({ where: { league_id: league.id, is_active: true } }),
    prisma.bonus_trigger_types.count({ where: { league_id: league.id, is_active: true } }),
    prisma.blindSchedule.findMany({ where: availableToLeague(league.id), select: { id: true, name: true } }),
  ]);
  return {
    settings,
    today,
    answers,
    hasGames,
    /** Rows a section has made, for the sections that make any. */
    rows: {
      venues,
      seasons: seasons.length,
      game_format: ownSchedules,
      extras: ownTriggers,
    } as Partial<Record<OnboardingSection, number>>,
    seasons,
    scheduleNames: new Map(schedules.map((s) => [s.id, s.name])),
  };
}
type Setup = Awaited<ReturnType<typeof readSetup>>;

/** The owner's answer, or what the league's data says when there is none. */
function stateOf(section: OnboardingSection, { answers, rows, settings }: Setup) {
  const changed = settings.valueSources.setByLeague as string[];
  // Every league has a name, so that alone doesn't mean the owner looked at it
  const started =
    (rows[section] ?? 0) > 0 || SECTIONS[section].settings.some((key) => key !== 'leagueName' && changed.includes(key));
  const answer = answers.get(section);
  // Changed after the owner kept the standard settings: no longer the standard ones
  if (answer === 'defaults' && started) return 'done';
  if (answer && answer !== 'open') return answer;
  return started ? 'started' : 'not_started';
}

function interview(league: McpLeague, section: OnboardingSection, setup: Setup) {
  const { title, questions, settings, tools, goodToKnow, noDefaults, ifSkipped, pages } = SECTIONS[section];
  return {
    section,
    title,
    questions,
    ...(settings.length && {
      settings: WORKING_SETTINGS.filter(({ key }) => settings.includes(key)).map(({ key, meaning, default: standard }) => ({
        key,
        label: meaning.label,
        whatItDoes: meaning.whatItDoes,
        now: valueText(key, settingValue(setup.settings, key), setup.scheduleNames),
        ...(key !== 'leagueName' && { standard: valueText(key, standard, setup.scheduleNames) }),
      })),
    }),
    tools: [...(settings.length ? ['describe_settings', 'propose_setting_change'] : []), ...tools],
    goodToKnow:
      section === 'scoring' && setup.hasGames
        ? ['A game was already finalized, so the owner changes the scoring on the Scoring page. Propose it anyway: that gives the steps.']
        : goodToKnow,
    canUseDefaults: !noDefaults,
    ifSkipped,
    adminPages: describeAdminPages(league, pages),
  };
}

/** What the first game still needs. */
function firstGame({ rows, seasons, today }: Setup) {
  const missing: string[] = [];
  if (!rows.venues) missing.push('An active venue: without one a game cannot be finalized.');
  if (seasons.length === 0) missing.push('A season: without one games count in no rankings.');
  const [next] = seasons;
  return {
    ready: missing.length === 0,
    missing,
    ...(next &&
      next.start_date > today && {
        note: `The first season, "${next.name}", starts on ${day(next.start_date)}. Games before that day count in no rankings.`,
      }),
  };
}

export async function getOnboardingStatus(league: McpLeague, asked?: OnboardingSection) {
  const setup = await readSetup(league);
  const sections = ONBOARDING_SECTIONS.map((section, i) => ({
    number: i + 1,
    section,
    title: SECTIONS[section].title,
    state: stateOf(section, setup),
  }));
  const open = sections.filter(({ state }) => !ANSWERED.includes(state));
  const current = asked ?? open[0]?.section;
  const later = sections.filter(({ state }) => state === 'skipped').map(({ title }) => title);

  return {
    league: setup.settings.leagueName,
    today: day(setup.today),
    finished: open.length === 0,
    progress: `${sections.length - open.length} of ${sections.length} sections answered`,
    sections,
    ...(later.length && { leftForLater: later }),
    ...(setup.hasGames && {
      alreadyRunning:
        'This league has finalized games, so it is not new. Ask whether the owner wants the whole interview or only some sections, and say what is set already.',
    }),
    firstGame: firstGame(setup),
    current: current ? interview(league, current, setup) : null,
    nextStep: current
      ? 'Ask the questions of this section only, in plain words, and suggest common answers. Say the owner can also keep the standard settings (if canUseDefaults) or skip it for now, and name every page in adminPages as a link, for changing it later. Propose the changes, show the summary, and apply them after a clear yes. Then call save_onboarding_answer, which gives the next section.'
      : 'The interview is finished. Give a short summary of what is set up, what was left for later and what the first game still needs. The owner can go back to any section.',
  };
}

/**
 * Records that the owner finished, skipped or reopened a section. Changes
 * nothing players see, so it needs no proposal; it is in the change log.
 */
export async function saveOnboardingAnswer(
  { league, playerUid, clientName }: ChangeContext,
  { section, answer }: z.infer<typeof onboardingAnswerInput>
) {
  const { title, noDefaults, settings } = SECTIONS[section];
  if (answer === 'defaults' && noDefaults) {
    throw new ChangeInputError(`Not saved. ${noDefaults} Ask the owner the questions, or save it as skipped.`);
  }
  if (answer === 'done' || answer === 'defaults') {
    const setup = await readSetup(league);
    if (answer === 'done' && noDefaults && !setup.rows[section]) {
      throw new ChangeInputError(
        `Not saved. ${title} cannot be done yet: the league has no active ${section === 'venues' ? 'venue' : 'season that is running or still to come'}. Propose one and apply it after the owner's yes, or save the section as skipped.`
      );
    }
    const changed = (setup.settings.valueSources.setByLeague as string[]).filter(
      (key) => key !== 'leagueName' && settings.includes(key)
    );
    if (answer === 'defaults' && changed.length) {
      throw new ChangeInputError(
        `Not saved. These settings do not have their standard value: ${changed.join(', ')}. If the owner wants the standard ones, propose that first. If they want to keep what is set, save the section as done.`
      );
    }
  }
  await saveOnboarding(league.id, section, answer, { playerUid, source: 'assistant', clientName });
  return { saved: { section, title, answer }, ...(await getOnboardingStatus(league)) };
}

/** The shortcut some assistants show. The tools work the same without it. */
export const ONBOARDING_PROMPT = `Help me set up my poker league. Call get_onboarding_status and interview me one section at a time, in plain words. Show me each change before you make it and wait for my yes.`;
