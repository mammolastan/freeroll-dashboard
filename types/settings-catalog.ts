/**
 * What every league setting means, in plain words, for the league assistant.
 *
 * One entry per key of LeagueConfig. `npm run check:settings` (part of the
 * build) fails if a key has no entry here, so a new setting can't be forgotten.
 *
 * Every description was checked against the code that reads the setting, not
 * against its label on the admin page. Where the two disagree, the text says
 * what really happens. Keep it that way: when a setting changes, update it here.
 *
 * Each entry is also a zod schema, so a value can be validated before it is
 * saved. The admin pages don't use these schemas yet.
 */
import { z } from 'zod';
import { THEME_PRESETS } from '@/lib/themes';
import { DEFAULT_LEAGUE_CONFIG, DEFAULT_SCORING_SYSTEM, LEAGUE_TIMEZONES } from '@/types/league-config';

export const SETTING_AREAS = {
  identity: 'League name, time zone and league image',
  branding: 'Colors of the league pages',
  installed_app: 'How the league looks when installed on a phone',
  scoring: 'Points for each finishing place',
  bonus_triggers: 'Extra points for special hands or events during a game',
  game_defaults: 'What every new game starts with: chat, self check-in, blinds, start points',
  blind_schedules: 'Blind levels, breaks and when self check-in closes',
  seasons: 'Date ranges that decide which games count in which rankings',
  venues: 'Places where games are played',
  badges: 'Awards shown on player profiles and rankings',
  homepage: 'Which pages appear on the homepage and in the menu',
  tv_screen: 'The big screen shown during a game',
  sms: 'Text messages to players',
  player_emails: 'Emails the site sends to players',
  housekeeping: 'The weekly check for league data that needs cleaning up',
} as const;

export type SettingArea = keyof typeof SETTING_AREAS;

/**
 * Admin pages the owner is sent to, by their folder under app/l/[leagueSlug]/admin,
 * with the name at the top of the page. `npm run check:settings` checks they exist.
 */
export const ADMIN_PAGES = {
  settings: 'Identity',
  branding: 'Branding',
  scoring: 'Scoring',
  'bonus-triggers': 'Bonus Triggers',
  'game-defaults': 'Game Defaults',
  'blind-schedules': 'Blind Schedules',
  seasons: 'Seasons',
  venues: 'Venues',
  badges: 'Badges',
  navigation: 'Navigation',
  'tv-screen-layout': 'TV screen layout',
  sms: 'SMS',
  tournaments: 'Tournaments',
  'tournament-entry': 'Tournament Entry',
  members: 'Members',
  trends: 'Trends',
  feedback: 'Feedback',
  help: 'Help & Training',
} as const;

export type AdminPage = keyof typeof ADMIN_PAGES;

/** How much trouble a careless change can cause. */
export type Risk = 'low' | 'medium' | 'high';

interface Meaning {
  area: SettingArea;
  /** The label on the admin page. */
  label: string;
  whatItDoes: string;
  whenToUseIt: string;
  affects: string;
  risk: Risk;
  adminPage: AdminPage;
}

export type SettingMeaning =
  | (Meaning & { status: 'working' })
  /** Saved but read by nothing. Never described or offered to anyone. */
  | { status: 'no_effect'; reason: string }
  /** Works, but only its own admin page can set it. Not described or offered to the assistant. */
  | { status: 'page_only'; reason: string };

const meanings = z.registry<SettingMeaning>();

const pageOnly = <T extends z.ZodType>(schema: T, reason: string): T => {
  meanings.add(schema, { status: 'page_only', reason });
  return schema;
};

const working = <T extends z.ZodType>(schema: T, meaning: Meaning): T => {
  meanings.add(schema, { status: 'working', ...meaning });
  return schema;
};

const NEW_GAMES_ONLY = 'Games created from now on. Games that already exist keep their own choice.';
const TILE_HIDES_LINK =
  'Homepage and menu, for everyone. The page itself still opens for anyone who has its address.';

const tile = (label: string, whatItDoes: string, whenToUseIt: string, risk: Risk = 'low', affects = TILE_HIDES_LINK) =>
  working(z.boolean(), {
    area: 'homepage',
    label,
    whatItDoes,
    whenToUseIt,
    affects,
    risk,
    adminPage: 'navigation',
  });

// A new schema for each color: descriptions are kept per schema, so a shared one would keep only the last
const hexColor = () => z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** The whole league configuration. The nesting matches LeagueConfig exactly. */
export const leagueConfigSchema = z.object({
  leagueName: working(z.string().trim().min(1).max(255), {
    area: 'identity',
    label: 'League Name',
    whatItDoes:
      'The name shown on the homepage, in the menu bar, browser tabs, password emails, at the start of every text message, and in the text players agree to when they opt in to texts.',
    whenToUseIt: 'When the league is renamed. The web address of the league does not change with it.',
    affects:
      'Every page at once. A longer name leaves less room in text messages, which are limited to 160 characters in total.',
    risk: 'medium',
    adminPage: 'settings',
  }),
  leagueImageUrl: working(z.string().nullable(), {
    area: 'identity',
    label: 'League Image',
    whatItDoes:
      'The picture that spins while league pages load. Without one, players see a poker chip. It is not the app icon.',
    whenToUseIt: 'To show the league logo on loading screens.',
    affects: 'Loading screens only. Saved as soon as it is uploaded; there is no Save button for it.',
    risk: 'low',
    adminPage: 'settings',
  }),
  timezone: working(z.enum(LEAGUE_TIMEZONES), {
    area: 'identity',
    label: 'Timezone',
    whatItDoes:
      'Decides which month counts as "this month" on the Venues page, how game dates are written, the clock on the TV screen, and the start time recorded when a director starts a game that has no time set.',
    whenToUseIt: 'Once, when the league is set up, to match where it plays.',
    affects:
      'Dates and "this month" totals. It does not move the dates of games already played.',
    risk: 'medium',
    adminPage: 'settings',
  }),
  pwa: z.object({
    shortName: working(z.string().max(12), {
      area: 'installed_app',
      label: 'Short Name',
      whatItDoes:
        'The name under the app icon when a player installs the league on their phone. Empty means the league name is used. iPhones suggest the full league name instead.',
      whenToUseIt: 'When the league name is too long to fit under an icon (12 characters at most).',
      affects: 'Mostly new installs. Phones that already have the app may keep the old name for a while.',
      risk: 'low',
      adminPage: 'settings',
    }),
    themeColor: working(hexColor(), {
      area: 'installed_app',
      label: 'Theme Color',
      whatItDoes:
        "The color of the phone's browser bar and of the installed app's top bar. It does not change the colors of the pages; the Color Theme on the Branding page does that.",
      whenToUseIt: 'To match the browser bar to the league colors.',
      affects: 'The bar around the page on phones.',
      risk: 'low',
      adminPage: 'settings',
    }),
    backgroundColor: working(hexColor(), {
      area: 'installed_app',
      label: 'Background Color',
      whatItDoes:
        'The color of the opening screen of the installed app. It also fills the edges of the app icon, but only at the moment an icon is uploaded.',
      whenToUseIt: 'Before uploading the app icon. Upload the icon again if this color is changed later.',
      affects: 'The installed app only, not the web pages.',
      risk: 'low',
      adminPage: 'settings',
    }),
    logoUrl: working(z.string(), {
      area: 'installed_app',
      label: 'App Icon',
      whatItDoes:
        'The icon of the installed app, the browser tab and push notifications. Without one, the standard Open Bar League icon is used.',
      whenToUseIt: 'To put the league logo on the home screen of players. A 512 by 512 PNG works best.',
      affects: 'New installs and notifications. Phones that already have the app may keep the old icon for a while.',
      risk: 'low',
      adminPage: 'settings',
    }),
  }),
  branding: z.object({
    themeId: working(z.enum(THEME_PRESETS.map((theme) => theme.id)), {
      area: 'branding',
      label: 'Color Theme',
      whatItDoes: `The colors of menus, buttons and ranking cards. Choices: ${THEME_PRESETS.map(
        (theme) => `${theme.id} (${theme.name})`
      ).join(', ')}. Custom colors are not possible.`,
      whenToUseIt: 'To give the league its own look.',
      affects: 'The colors on league pages, for everyone, at once.',
      risk: 'low',
      adminPage: 'branding',
    }),
  }),
  badgesEnabled: working(z.boolean(), {
    area: 'badges',
    label: 'Display Badges',
    whatItDoes:
      'Shows or hides badges everywhere players can see them: profiles, season rankings, the Badges page and its link, and the Recent Badges slide on the TV screen. It covers all badges at once; single badges cannot be switched off.',
    whenToUseIt: 'Switch it off when the league does not give out badges.',
    affects:
      'When off, it wins over the Badges tile on the Navigation page and Recent Badges on the TV screen layout page. When on, those two still decide for their own place. TV screens follow the next time they are opened or reloaded. Admins can still award badges. Badges already awarded are kept and come back when it is switched on again.',
    risk: 'low',
    adminPage: 'badges',
  }),
  bonusPointsEnabled: working(z.boolean(), {
    area: 'bonus_triggers',
    label: 'Enable Bonus Triggers',
    whatItDoes:
      'Lets tournament directors give players extra points during a game for things the league chooses, such as a special hand.',
    whenToUseIt: 'When the league rewards more than the finishing place.',
    affects:
      'Only the buttons for giving bonuses. Switching it off does not take back bonus points already given: they stay in the rankings, and bonuses already given in a running game still count when it is finalized.',
    risk: 'medium',
    adminPage: 'bonus-triggers',
  }),
  scoringSystem: z.object({
    rules: working(
      z
        .array(z.object({ placement: z.int().min(1), points: z.int().min(0) }))
        .min(1)
        .refine((rules) => new Set(rules.map((rule) => rule.placement)).size === rules.length, {
          message: 'Each place may be listed only once',
        }),
      {
        area: 'scoring',
        label: 'Place and Points table',
        whatItDoes:
          'The points for each finishing place. The admin page also offers two ready-made tables: Standard (10, 7, 6, 5, 4, 3, 2, 1 for the top 8) and 10-point spread (100 down to 10 for the top 10).',
        whenToUseIt: 'To decide how much winning is worth and how many places earn points.',
        affects:
          'Games finalized after the change, including a game being played right now. Past games keep their points, because points are stored when a game is finalized. Two exceptions: editing the placements of a past game, or reverting it to draft and finalizing it again, uses the current table. Changing it in the middle of a season mixes two point systems in one ranking.',
        risk: 'high',
        adminPage: 'scoring',
      }
    ),
    defaultPoints: working(z.int().min(0), {
      area: 'scoring',
      label: 'Default Points',
      whatItDoes: 'The points for every player who finishes outside the places in the table.',
      whenToUseIt: 'Keep it at 0 so only the listed places score, or raise it so everyone gets something.',
      affects:
        'The same games as the points table. It is added on top of start points, so check that setting too before saying who gets nothing.',
      risk: 'high',
      adminPage: 'scoring',
    }),
  }),
  gameDefaults: z.object({
    allowChat: working(z.boolean(), {
      area: 'game_defaults',
      label: 'Allow Chat',
      whatItDoes:
        'Shows the chat on the game page and on the TV screen. Reading is open to everyone; writing needs a signed-in account. When off, player messages are refused; the director can still post messages and photos.',
      whenToUseIt: 'Switch it off when the league does not want player messages on the big screen.',
      affects: `${NEW_GAMES_ONLY} The director can change it for each game.`,
      risk: 'low',
      adminPage: 'game-defaults',
    }),
    allowSelfCheckIn: working(z.boolean(), {
      area: 'game_defaults',
      label: 'Allow Self Check-In',
      whatItDoes:
        'Shows the Check In button on the game page. When off, only the tournament director can add players.',
      whenToUseIt: 'On for busy nights, so players add themselves by phone. Off when the director wants to register everyone.',
      affects: `${NEW_GAMES_ONLY} The director can change it for each game. It works for everyone or for no one: no account is needed to check in, and it cannot be limited to members or to people at the venue.`,
      risk: 'medium',
      adminPage: 'game-defaults',
    }),
    defaultBlindScheduleId: working(z.int().positive().nullable(), {
      area: 'game_defaults',
      label: 'Default Blind Schedule',
      whatItDoes:
        'The blind schedule every new game starts with. Empty means the Standard schedule. The number is the id given by list_blind_schedules.',
      whenToUseIt: 'When most games use the same schedule and it is not Standard.',
      affects: `${NEW_GAMES_ONLY} The director can change it for each game. If the chosen schedule is deleted, new games use Standard.`,
      risk: 'low',
      adminPage: 'game-defaults',
    }),
    defaultStartPoints: working(z.int().min(0).max(1000), {
      area: 'game_defaults',
      label: 'Default Start Points',
      whatItDoes: 'Points every player gets just for playing, added to the points for their finishing place.',
      whenToUseIt: 'To reward attendance. Keep it at 0 when only the top places should score.',
      affects: `${NEW_GAMES_ONLY} The director can change it for each game, and it can be corrected later per game on the Tournaments page, where it is called Bonus Points.`,
      risk: 'medium',
      adminPage: 'game-defaults',
    }),
    defaultTDMessage: working(z.string(), {
      area: 'tv_screen',
      label: 'Default TD Message',
      whatItDoes:
        'The text on the TV screen while the tournament director has not posted a message in that game. Markdown formatting works.',
      whenToUseIt: 'For house rules, a welcome or a sponsor line.',
      affects:
        'The TV screen of every game without messages, including games already running. It disappears from a game as soon as the director posts a message or photo there.',
      risk: 'low',
      adminPage: 'tv-screen-layout',
    }),
  }),
  smsEnabled: working(z.boolean(), {
    area: 'sms',
    label: 'SMS Notifications',
    whatItDoes:
      'Adds a phone number and a text-message opt-in to sign-up and to the player profile, and shows the Send SMS form to admins. No text is ever sent automatically; someone has to write and send each one.',
    whenToUseIt: 'When the league wants to send announcements by text message.',
    affects:
      'Sign-up and profile pages. Only players who opted in receive texts. Switching it off hides the fields and stops texts from being sent, but keeps the numbers and opt-ins already given.',
    risk: 'medium',
    adminPage: 'sms',
  }),
  weeklyCleanupEmail: working(z.boolean(), {
    area: 'housekeeping',
    label: 'Weekly cleanup email',
    whatItDoes:
      "Emails the league's owners on Monday, from 9:00 in the league's time zone, when the weekly check found something that needs attention, such as games missing a season or a tournament that was never finalized. It gives counts and links, never player names. Nothing to report means no email.",
    whenToUseIt: 'When an owner wants a reminder without opening the admin pages.',
    affects:
      'Only the owners who have an email address on their account; admins and players get nothing. It starts on the next Monday. The weekly check itself runs either way, and the admin dashboard shows what it found. An owner can send themselves one test email a week from the Identity page.',
    risk: 'low',
    adminPage: 'settings',
  }),
  resultEmails: working(z.boolean(), {
    area: 'player_emails',
    label: 'Result emails',
    whatItDoes:
      'Emails every player of a game about 15 minutes after its tournament is finalized: their place and points, a link to the results, their new place in the season, and five stars to rate the night. A star opens a page where they can add what was good or bad, a comment, and whether the league may contact them. No login needed. Owners read the answers on the Feedback page.',
    whenToUseIt: 'When the league wants players to see their result right away and wants to hear how the nights are going.',
    affects:
      'Only players with an email address on their account who did not unsubscribe. People who play two games in a night usually get one email: nothing is sent while they are checked in to another active game, and once the last one is finalized they get the email for the game they placed better in. Games finalized more than 3 days after their date send nothing. Players see that their name and answers are shown to the owners. It starts with the next tournament that is finalized.',
    risk: 'medium',
    adminPage: 'settings',
  }),
  resultEmailTestFor: pageOnly(z.string().max(50).nullable(), 'The Identity page fills in the account of the owner who turns it on.'),
  homepageTiles: z.object({
    recentGames: tile('Recent Games', 'Shows the link to finished games and their results.', 'Nearly always on.'),
    activeGames: tile(
      'Active Games',
      'Shows the link to games in progress, where players open a game and check in. Also a shortcut in the installed app.',
      'On whenever players check themselves in. When off, players need the QR code or a direct link to find a game.',
      'medium'
    ),
    monthlyRankings: tile(
      'Monthly Rankings',
      'Shows the link to the monthly page, which lists the top 4 players at each venue in a month.',
      'For leagues that reward the best players at each venue every month. It stays empty until there is an active season of type "monthly".'
    ),
    statsPlus: tile(
      'Stats Plus',
      'Shows the link to a page with detailed statistics about the signed-in player.',
      'For leagues whose players have accounts. Visitors who are not signed in see an empty page.'
    ),
    players: tile(
      'Players',
      'Shows the link to the list of all players and their profiles.',
      'On for most leagues. Hiding it does not make profiles private.'
    ),
    venues: tile('Venues', 'Shows the link to the venues played this month, with their top players.', 'When the league plays at more than one place.'),
    badges: tile(
      'Badges',
      'Shows the link to the page that explains the badges this league can give.',
      'When the league gives out badges. The link only shows while Display Badges is also on.'
    ),
    installApp: tile(
      'Install App',
      'Shows the button that helps players install the league on their phone.',
      'On to encourage installing.',
      'low',
      'The homepage button only. A browser may still show its own offer to install the app.'
    ),
  }),
  tvScreenSettings: z.object({
    slideRotationSeconds: working(z.int().min(5).max(60), {
      area: 'tv_screen',
      label: 'Slide Duration',
      whatItDoes:
        'How long each slide stays on the TV screen. One setting for both moving columns: messages and chat, and ads and other slides. The admin page offers 5, 10, 15, 20, 30, 45 or 60 seconds.',
      whenToUseIt: 'Longer when slides have much text to read.',
      affects: 'All TV screens the next time they are opened or reloaded.',
      risk: 'low',
      adminPage: 'tv-screen-layout',
    }),
    featuredModules: z.object({
      otherActiveGames: working(z.boolean(), {
        area: 'tv_screen',
        label: 'Other Active Games',
        whatItDoes: 'Adds a slide for each other league game that is being played at the same time.',
        whenToUseIt: 'When several venues play on the same night.',
        affects:
          'TV screens the next time they are opened or reloaded. Directors can change it for a single game. Nothing shows when no other game has started.',
        risk: 'low',
        adminPage: 'tv-screen-layout',
      }),
      recentBadges: working(z.boolean(), {
        area: 'tv_screen',
        label: 'Recent Badges',
        whatItDoes: 'Adds a slide with players who recently earned a badge.',
        whenToUseIt: 'When the league gives out badges.',
        affects:
          'TV screens the next time they are opened or reloaded. Directors can change it for a single game. It only shows while Display Badges is also on.',
        risk: 'low',
        adminPage: 'tv-screen-layout',
      }),
    }),
  }),
});

// ---------------------------------------------------------------------------
// The catalog: the schema above as a flat list
// ---------------------------------------------------------------------------

export interface CatalogEntry {
  /** Path in LeagueConfig, e.g. "gameDefaults.allowChat". */
  key: string;
  schema: z.ZodType;
  default: unknown;
  meaning: SettingMeaning;
}

/** A setting's value in a config, or undefined. */
export function settingValue(config: object, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>((value, part) => (value as Record<string, unknown> | undefined)?.[part], config);
}

// leagueName has no default: it lives in its own column and is always the league's own
const DEFAULTS = { ...DEFAULT_LEAGUE_CONFIG, leagueName: null, scoringSystem: DEFAULT_SCORING_SYSTEM };

function flatten(object: z.ZodObject, prefix = ''): CatalogEntry[] {
  return Object.entries(object.shape).flatMap(([name, schema]) => {
    const key = prefix + name;
    const meaning = meanings.get(schema as z.ZodType);
    if (meaning) return [{ key, schema: schema as z.ZodType, default: settingValue(DEFAULTS, key), meaning }];
    if (schema instanceof z.ZodObject) return flatten(schema, `${key}.`);
    throw new Error(`Setting ${key} has no description in types/settings-catalog.ts`);
  });
}

export const SETTINGS_CATALOG: CatalogEntry[] = flatten(leagueConfigSchema);

export type WorkingSetting = CatalogEntry & { meaning: Meaning & { status: 'working' } };

export const WORKING_SETTINGS = SETTINGS_CATALOG.filter(
  (entry): entry is WorkingSetting => entry.meaning.status === 'working'
);

// ---------------------------------------------------------------------------
// Setup kept in its own tables instead of in LeagueConfig
// ---------------------------------------------------------------------------

export interface SetupEntry extends Meaning {
  key: string;
  /** The assistant tool that lists what the league has. */
  listTool: string;
  /** Limits and surprises an owner should hear about. */
  goodToKnow: string[];
}

export const SETUP_CATALOG: SetupEntry[] = [
  {
    key: 'venues',
    area: 'venues',
    label: 'Venues',
    listTool: 'list_venues',
    whatItDoes: 'The places a tournament director can pick when creating a game. Every game needs one.',
    whenToUseIt: 'Add one for each place the league plays at. Mark a place inactive when the league stops going there.',
    affects:
      'Active venues appear when creating a game. Making one inactive hides it there and keeps its past games and results. A venue with games cannot be deleted.',
    risk: 'low',
    adminPage: 'venues',
    goodToKnow: [
      'Venue Location is the map position on the venue form. The TV screen uses it for the weather at that venue; without it, no weather shows. It does not limit who can check in.',
      'The address and notes are only shown to admins. They are not shared with the assistant.',
      'A venue has no day, time, scoring or blinds of its own. Those are chosen for each game, starting from the Game Defaults.',
      'A venue name can be used only once on the whole Open Bar League site. If another league has taken it, add the city or the league name.',
    ],
  },
  {
    key: 'seasons',
    area: 'seasons',
    label: 'Competition Seasons',
    listTool: 'list_seasons',
    whatItDoes:
      'A season is a name, a type (such as season, quarterly or monthly) and two dates. Each type gets its own rankings page, where players add up the points of the games that belong to the season.',
    whenToUseIt: 'Create the next season before its first game.',
    affects:
      'When a game is created, every active season covering its date is ticked for it. That tick, not the dates, decides whether the game counts. So a new season, or new dates, do not pick up games that already exist.',
    risk: 'high',
    adminPage: 'seasons',
    goodToKnow: [
      'Rankings start at zero in a new season, because only its own games count. Nothing from earlier seasons is deleted.',
      'Monthly seasons work the same way: the Monthly Rankings page counts the games that belong to the month, and shows the top 4 at each venue.',
      'A past game can be added to or taken out of any active season on the Tournaments page, whatever the type of season. The connected AI assistant can add games that miss a season, after the owner confirms.',
      'Making a season inactive hides it from the rankings and stops new games from joining it. The games keep their link to it.',
      'A change can take up to an hour to show on the rankings page.',
    ],
  },
  {
    key: 'blindSchedules',
    area: 'blind_schedules',
    label: 'Blind Schedules',
    listTool: 'list_blind_schedules',
    whatItDoes:
      'The levels of a game: how long each lasts, the small and big blind, the ante, and the breaks. Open Bar League provides system schedules; a league can add its own.',
    whenToUseIt: 'To make games shorter or longer, add breaks, or close self check-in after a certain level.',
    affects:
      'New games start with the default chosen on the Game Defaults page, and the director can pick another one. Editing a schedule also changes games in progress that use it, unless the director edited the levels for that game.',
    risk: 'medium',
    adminPage: 'blind-schedules',
    goodToKnow: [
      'System schedules cannot be edited or deleted. Create a league schedule starting from one instead.',
      'Self Check-in Cutoff is part of a schedule: after the chosen level, the Check In button closes. No cutoff means players can check themselves in all game long.',
      'Do not delete a schedule that a running game uses: its timer would fall back to a basic emergency schedule.',
    ],
  },
  {
    key: 'bonusTriggers',
    area: 'bonus_triggers',
    label: 'Bonus Triggers',
    listTool: 'list_bonus_triggers',
    whatItDoes:
      'Named bonuses with a number of points, such as a special hand. The director gives them to players during a game, more than once if needed.',
    whenToUseIt: 'To reward special hands, bounties or anything else besides the finishing place.',
    affects:
      'Points are stored when a game is finalized, using the value of the trigger at that moment. Changing it later does not alter past games. The points count in all rankings.',
    risk: 'medium',
    adminPage: 'bonus-triggers',
    goodToKnow: [
      'Enable Bonus Triggers must be on before directors can give them.',
      'A trigger provided by Open Bar League, such as Bounty Chip, can be given right away. Editing it makes the league its own copy, for example with other points. Switching that copy off hides the trigger from directors.',
      'The site cannot detect special hands. A director has to give each bonus by hand, before the game is finalized.',
      'Points can be 0 or more, never negative.',
    ],
  },
  {
    key: 'badges',
    area: 'badges',
    label: 'Available Badges',
    listTool: 'list_badges',
    whatItDoes: 'The awards a league can give to players. They are decoration and never add points.',
    whenToUseIt: 'To celebrate something, such as winning a charity tournament. An admin awards a badge by hand on the Badges page.',
    affects: 'Player profiles, season rankings and the Recent Badges slide on the TV screen.',
    risk: 'low',
    adminPage: 'badges',
    goodToKnow: [
      'Leagues cannot create their own badges or hide single ones; the platform operator manages the list.',
      'The admin pages have no button to remove a badge from a player. The connected AI assistant can do it, after the owner confirms. Without one, the platform operator has to remove it.',
      'The public Badges page shows only the badges this league can give. It is empty while Display Badges is off.',
    ],
  },
];

/** True for every league, and often asked about. There is no setting for these. */
export const LEAGUE_FACTS = [
  'Points are stored when a game is finalized. Changing the scoring does not alter past games.',
  'Guests can always check in without an account. When self check-in is on for a game it is on for everyone; it cannot be limited to members.',
  'Player sign-ups are always open. They cannot be closed or approved by hand.',
  'Games do not repeat by themselves. A director creates each game, with its own date and venue.',
];
