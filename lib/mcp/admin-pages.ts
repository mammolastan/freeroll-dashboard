import { issuer, McpLeague } from '@/lib/mcp/config';
import { ADMIN_PAGES, AdminPage } from '@/types/settings-catalog';

/**
 * Links to a league's admin pages: the only place that makes them for the
 * assistant, the weekly email and the dashboard, so names and addresses agree.
 */

export const adminBase = (league: Pick<McpLeague, 'slug'>) => `${issuer()}/l/${league.slug}/admin`;

export const adminPageLink = (league: Pick<McpLeague, 'slug'>, page: AdminPage) => ({
  name: ADMIN_PAGES[page],
  url: `${adminBase(league)}/${page}/`,
});

/** What an owner can do or see on each page. Only what the page really offers. */
const USED_FOR: Record<AdminPage, string> = {
  tournaments: 'finalized games: their date, venue, bonus points and the seasons they count in',
  'tournament-entry': 'run, finish, finalize, reopen or delete a tournament',
  seasons: 'create and edit seasons, switch them on or off',
  venues: 'add and edit venues, switch them on or off',
  members: 'look up, add and edit players; called Players in the menu. It cannot merge players or remove badges',
  badges: 'switch badges on or off and award one. It cannot remove one',
  'blind-schedules': 'create, edit and delete blind schedules',
  'bonus-triggers': 'switch bonus triggers on or off, add and edit them',
  scoring: 'points for each place',
  'game-defaults': 'what new games start with',
  navigation: 'homepage tiles and menu links',
  'tv-screen-layout': 'slides, ads and the default message on the TV screen',
  sms: 'text messages',
  settings: 'league name, time zone, league image, app icon, weekly cleanup email, result emails to players',
  branding: 'color theme',
  trends: 'charts of player activity',
  feedback: 'what players said about their nights in answer to the result emails; league owners only',
  help: 'the how-to guides',
};

/** These pages with their full address for this league and what each is for. */
export const describeAdminPages = (league: McpLeague, pages: AdminPage[]) =>
  pages.map((page) => ({ ...adminPageLink(league, page), usedFor: USED_FOR[page] }));

export const allAdminPages = (league: McpLeague) => describeAdminPages(league, Object.keys(ADMIN_PAGES) as AdminPage[]);

/** The same as a list, for the server instructions. */
export const adminPageList = (league: McpLeague) =>
  [
    `[Dashboard](${adminBase(league)}/): overview, and what the weekly check found`,
    ...allAdminPages(league).map(({ name, url, usedFor }) => `[${name}](${url}): ${usedFor}`),
  ]
    .map((line) => `  - ${line}`)
    .join('\n');

/** The page where the owner can do or see the same as a tool. Tools without one are left out. */
const TOOL_PAGE: Partial<Record<string, AdminPage>> = {
  list_venues: 'venues',
  list_seasons: 'seasons',
  list_blind_schedules: 'blind-schedules',
  list_bonus_triggers: 'bonus-triggers',
  list_badges: 'badges',
  list_guides: 'help',
  find_players: 'members',
  list_games: 'tournaments',
  get_game: 'tournaments',
  propose_venue_change: 'venues',
  propose_season_change: 'seasons',
  propose_next_seasons: 'seasons',
  propose_season_tag_fix: 'tournaments',
  propose_blind_schedule_change: 'blind-schedules',
  propose_bonus_trigger_change: 'bonus-triggers',
  propose_bonus_points: 'tournaments',
  propose_badge_award: 'badges',
  propose_player_merge: 'members',
};
const TOOL_PAGE_NOTE: Partial<Record<string, string>> = {
  propose_bonus_points: 'This page can only set one bonus for everyone in a game, not for some of the players.',
  propose_player_merge: 'Only to look at both players. This page cannot merge them.',
};

/** Pages a text names, such as "on the Seasons page", whose link isn't in it yet. */
function namedWithoutLink(league: McpLeague, text: string) {
  return (Object.keys(ADMIN_PAGES) as AdminPage[])
    .filter((page) => {
      const name = ADMIN_PAGES[page];
      return page === 'tournament-entry' ? /\btournament entry\b/i.test(text) : text.includes(`${name} page`);
    })
    .map((page) => adminPageLink(league, page))
    .filter(({ url }) => !text.includes(url));
}

/** Adds the links to what a tool returns: its own page, and any page the result names. */
export function withAdminPages(league: McpLeague, tool: string, result: object): object {
  const page = TOOL_PAGE[tool];
  const note = TOOL_PAGE_NOTE[tool];
  const linked =
    page && !('adminPage' in result)
      ? { ...result, adminPage: { ...adminPageLink(league, page), ...(note && { note }) } }
      : result;
  const more = namedWithoutLink(league, JSON.stringify(linked));
  return more.length ? { ...linked, adminPages: more } : linked;
}

/** The same for a refusal, which is plain text. */
export function withAdminLinks(league: McpLeague, text: string): string {
  const links = namedWithoutLink(league, text);
  return links.length ? `${text} Admin page: ${links.map(({ name, url }) => `[${name}](${url})`).join(', ')}.` : text;
}
