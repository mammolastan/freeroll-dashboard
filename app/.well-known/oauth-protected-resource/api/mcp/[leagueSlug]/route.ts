import { getMcpLeague, issuer, resourceUrl, SCOPE } from '@/lib/mcp/config';
import { json, notFound } from '@/lib/mcp/http';

export const dynamic = 'force-dynamic';

/** Tells an assistant who controls access to one league's address (RFC 9728). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ leagueSlug: string }> }
) {
  const league = await getMcpLeague({ slug: (await params).leagueSlug });
  if (!league) return notFound();
  return json({
    resource: resourceUrl(league.slug),
    resource_name: `${league.name} on Open Bar League`,
    authorization_servers: [issuer()],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
  });
}
