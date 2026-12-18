import { createMcpHandler } from '@modelcontextprotocol/server';
import { getMcpLeague, issuer, McpLeague, resourceMetadataUrl, SCOPE, SCOPES } from '@/lib/mcp/config';
import { verifyAccessToken } from '@/lib/mcp/connections';
import { clientIp, isRateLimited, json, logMcp, notFound, tooManyRequests } from '@/lib/mcp/http';
import { createLeagueServer, McpCaller } from '@/lib/mcp/tools';

export const dynamic = 'force-dynamic';

/**
 * A fresh server per request, so nothing is remembered between calls. The SDK
 * answers both the 2026-07-28 protocol and the older ones clients still use.
 */
const handler = createMcpHandler(
  // The league is always set by handle() below
  ({ authInfo }) =>
    createLeagueServer(authInfo?.extra?.league as McpLeague, authInfo?.extra?.caller as McpCaller),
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

async function handle(
  request: Request,
  { params }: { params: Promise<{ leagueSlug: string }> }
): Promise<Response> {
  const league = await getMcpLeague({ slug: (await params).leagueSlug });
  if (!league) return notFound();
  if (isRateLimited(`mcp:${clientIp(request.headers)}`, 240)) return tooManyRequests();

  const origin = request.headers.get('origin');
  if (origin && !allowedOrigins().includes(origin)) {
    logMcp('origin refused', { origin: origin.slice(0, 100) });
    return json({ error: 'origin_not_allowed' }, 403);
  }

  const token = /^Bearer ([\w-]{1,200})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const access = token ? await verifyAccessToken(token, league.slug) : null;
  if (!token || !access) {
    // This answer is what makes an assistant start, or repeat, the sign-in
    const challenge = [
      ...(token ? ['error="invalid_token"'] : []),
      `resource_metadata="${resourceMetadataUrl(league.slug)}"`,
      `scope="${SCOPE}"`,
    ].join(', ');
    logMcp('sign-in required', { league: league.slug, reason: token ? 'bad token' : 'no token' });
    return json({ error: token ? 'invalid_token' : 'unauthorized' }, 401, {
      'WWW-Authenticate': `Bearer ${challenge}`,
    });
  }
  if (isRateLimited(`connection:${access.connectionId}`, 60)) return tooManyRequests();

  const response = await handler.fetch(request, {
    authInfo: {
      token,
      clientId: access.clientId,
      scopes: SCOPES,
      expiresAt: Math.floor(access.expiresAt.getTime() / 1000),
      extra: {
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

export { handle as GET, handle as POST, handle as DELETE };
