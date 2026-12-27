import { getMcpLeague, issuer, McpAccess, resourceUrl, SCOPES } from '@/lib/mcp/config';
import { json, notFound } from '@/lib/mcp/http';

/** Tells an assistant who controls access to one of a league's addresses (RFC 9728). */
export function metadataRoute(access: McpAccess) {
  return async (_request: Request, { params }: { params: Promise<{ leagueSlug: string }> }) => {
    const league = await getMcpLeague({ slug: (await params).leagueSlug });
    if (!league) return notFound();
    return json({
      resource: resourceUrl(league.slug, access),
      resource_name: access === 'owner' ? `${league.name} on Open Bar League` : `My ${league.name} stats`,
      authorization_servers: [issuer()],
      scopes_supported: SCOPES[access],
      bearer_methods_supported: ['header'],
    });
  };
}
