import { prisma } from '@/lib/prisma';
import { getLeagueRole } from '@/lib/league-auth';

/** Read this league's settings and setup. */
export const READ_SCOPE = 'league:read';
/** Change this league's settings, each change only after the owner confirms it in the chat. */
export const WRITE_SCOPE = 'league:write';
/** Owners only ever approve both together, so every connection gets both. */
export const SCOPES = [READ_SCOPE, WRITE_SCOPE];
/** The granted scopes as one space-separated OAuth scope value. */
export const SCOPE = SCOPES.join(' ');

/**
 * What the consent page listed when the owner pressed Allow, stored with the
 * connection (mcp_connections.scope). Assistants never see it. Raise the number
 * whenever the tools share more than that page said: connections approved under an
 * older one stop working, and the assistant asks the owner to approve again.
 *
 *   league:read    the league's name and settings
 *   league:read/2  also venues, seasons, blind schedules, bonus triggers and badges
 *   league:read/3  also the cleanup report: games and unfinished tournaments by date,
 *                  venue and title, and problems in their seasons and places
 *   league:read/4  also players' names, nicknames, photos and badges (find_players and the
 *                  duplicate players check). Never their email, phone or other contact details
 *   league:write/5 also change the league's own settings, each change only after the owner
 *                  confirms it in the chat, and read the league change log
 *   league:write/6 also change venues (including an address the owner gives), seasons,
 *                  blind schedules and bonus triggers, and create next seasons, the same way
 *   league:write/7 also award badges to players and remove them, the same way
 *   league:write/8 also merge two players who are one person and undo that, the same way, and
 *                  see for such a pair how many games each has and whether they have a login
 *   league:write/9 also add past games to a season they miss, which changes rankings that
 *                  already count, and take out again the ones it added, the same way
 *   league:write/10 also set the scoring until the league's first game is finalized, and keep
 *                  track of which parts of the first setup the owner finished
 */
export const APPROVED_ACCESS = `${WRITE_SCOPE}/10`;

export const CODE_SECONDS = 2 * 60;
export const ACCESS_TOKEN_SECONDS = 60 * 60;
export const REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60;

/**
 * Leagues allowed to connect an assistant, from MCP_ENABLED_LEAGUES (comma
 * separated slugs). Unset means the feature is off and every endpoint is a 404.
 */
function enabledSlugs(): string[] {
  return (process.env.MCP_ENABLED_LEAGUES ?? '')
    .split(',')
    .map((slug) => slug.trim())
    .filter(Boolean);
}

/**
 * The site's public origin, e.g. https://openbarleague.com. Taken from
 * NEXTAUTH_URL, never from request headers, because clients and
 * tokens are checked against it. Null (feature off) if missing or not HTTPS.
 */
function publicOrigin(): string | null {
  try {
    const url = new URL(process.env.NEXTAUTH_URL ?? '');
    const isLocal = ['localhost', '127.0.0.1'].includes(url.hostname);
    return url.protocol === 'https:' || isLocal ? url.origin : null;
  } catch {
    return null;
  }
}

export function isMcpEnabled(): boolean {
  return enabledSlugs().length > 0 && publicOrigin() !== null;
}

/** Issuer identifier. Clients compare it character by character: no trailing slash. */
export function issuer(): string {
  const origin = publicOrigin();
  if (!origin) throw new Error('NEXTAUTH_URL must be an https address');
  return origin;
}

/**
 * Sign-in addresses. They end in a slash because next.config.js sets
 * trailingSlash: without it the site answers with a redirect first.
 */
export const oauthUrls = () => ({
  authorize: `${issuer()}/oauth/authorize/`,
  token: `${issuer()}/api/oauth/token/`,
  revoke: `${issuer()}/api/oauth/revoke/`,
});

/** The address an owner pastes into the assistant. server.mts serves it without a redirect. */
export function resourceUrl(leagueSlug: string): string {
  return `${issuer()}/api/mcp/${encodeURIComponent(leagueSlug)}`;
}

export function resourceMetadataUrl(leagueSlug: string): string {
  return `${issuer()}/.well-known/oauth-protected-resource/api/mcp/${encodeURIComponent(leagueSlug)}`;
}

export interface McpLeague {
  id: number;
  name: string;
  slug: string;
}

const leagueFields = { id: true, name: true, slug: true, is_active: true } as const;

/** The league, only if it exists, is active and is switched on for this feature. */
export async function getMcpLeague(
  where: { slug: string } | { id: number }
): Promise<McpLeague | null> {
  if (!isMcpEnabled()) return null;
  if ('slug' in where && !enabledSlugs().includes(where.slug)) return null;

  const league = await prisma.leagues.findUnique({ where, select: leagueFields });
  if (!league?.is_active || !enabledSlugs().includes(league.slug)) return null;
  return { id: league.id, name: league.name, slug: league.slug };
}

/** Finds the league a client asked for by its address. A trailing slash is tolerated. */
export async function getMcpLeagueByResource(resource: string): Promise<McpLeague | null> {
  const wanted = resource.replace(/\/$/, '');
  const slug = enabledSlugs().find((s) => resourceUrl(s) === wanted);
  return slug ? getMcpLeague({ slug }) : null;
}

/**
 * Whether this account belongs to the league AND is its owner right now. Both
 * matter: signing in can fall back to the same email's account in another league.
 */
export async function isLeagueOwner(playerUid: string, leagueId: number): Promise<boolean> {
  const player = await prisma.players_v2.findUnique({
    where: { uid: playerUid },
    select: { league_id: true },
  });
  if (player?.league_id !== leagueId) return false;
  return (await getLeagueRole(playerUid, leagueId)) === 'owner';
}
