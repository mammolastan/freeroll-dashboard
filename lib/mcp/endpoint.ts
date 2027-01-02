import { createMcpHandler } from '@modelcontextprotocol/server';
import { getMcpLeague, issuer, McpAccess, McpLeague, resourceMetadataUrl, SCOPES } from '@/lib/mcp/config';
import { verifyAccessToken } from '@/lib/mcp/connections';
import { clientIp, isRateLimited, json, logMcp, notFound, tooManyRequests } from '@/lib/mcp/http';
import { createPlayerServer } from '@/lib/mcp/player-tools';
import { createLeagueServer, McpCaller } from '@/lib/mcp/tools';

/**
 * A fresh server per request, so nothing is remembered between calls. The SDK
 * answers both the 2026-07-28 protocol and the older ones clients still use.
 */
const handler = createMcpHandler(
  // Always set by mcpRoute() below
  ({ authInfo }) => {
    const { league, caller, access } = authInfo?.extra as { league: McpLeague; caller: McpCaller; access: McpAccess };
    return access === 'player' ? createPlayerServer(league, caller) : createLeagueServer(league, caller);
  },
  {
    responseMode: 'json',
    maxSubscriptions: 0, // nothing to subscribe to, so never hold a connection open
    maxRequestBodySize: 64 * 1024,
    onerror: (error) => console.error('[mcp] request error:', error.message),
  }
);

// Assistants call from their own servers and normally send no Origin header
const allowedOrigins = () => [
  issuer(),
  'https://claude.ai',
  'https://claude.com',
  'https://chatgpt.com',
];

/**
 * Calls a minute from one address, before anyone is signed in. Assistants call
 * from a few addresses of their own, so all players share these: far more of
 * them than owners. Each connection has its own, lower limit below.
 */
const CALLS_PER_ADDRESS: Record<McpAccess, number> = { owner: 240, player: 1200 };

async function handle(request: Request, leagueSlug: string, kind: McpAccess): Promise<Response> {
  const league = await getMcpLeague({ slug: leagueSlug });
  if (!league) return notFound();
  if (isRateLimited(`mcp:${kind}:${clientIp(request.headers)}`, CALLS_PER_ADDRESS[kind])) return tooManyRequests();

  const origin = request.headers.get('origin');
  if (origin && !allowedOrigins().includes(origin)) {
    logMcp('origin refused', { origin: origin.slice(0, 100) });
    return json({ error: 'origin_not_allowed' }, 403);
  }

  const token = /^Bearer ([\w-]{1,200})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const access = token ? await verifyAccessToken(token, league.slug, kind) : null;
  if (!token || !access) {
    // This answer is what makes an assistant start, or repeat, the sign-in
    const challenge = [
      ...(token ? ['error="invalid_token"'] : []),
      `resource_metadata="${resourceMetadataUrl(league.slug, kind)}"`,
      `scope="${SCOPES[kind].join(' ')}"`,
    ].join(', ');
    logMcp('sign-in required', { league: league.slug, access: kind, reason: token ? 'bad token' : 'no token' });
    return json({ error: token ? 'invalid_token' : 'unauthorized' }, 401, {
      'WWW-Authenticate': `Bearer ${challenge}`,
    });
  }
  if (isRateLimited(`connection:${access.connectionId}`, 60)) return tooManyRequests();

  const response = await handler.fetch(request, {
    authInfo: {
      token,
      clientId: access.clientId,
      scopes: SCOPES[kind],
      expiresAt: Math.floor(access.expiresAt.getTime() / 1000),
      extra: {
        access: kind,
        league: access.league,
        caller: {
          connectionId: access.connectionId,
          playerUid: access.playerUid,
          clientName: access.clientName,
        } satisfies McpCaller,
      },
    },
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

/** The endpoint for one kind of connection, for each of its HTTP methods. */
export const mcpRoute =
  (kind: McpAccess) =>
  async (request: Request, { params }: { params: Promise<{ leagueSlug: string }> }) =>
    handle(request, (await params).leagueSlug, kind);
