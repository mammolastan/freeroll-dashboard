import OAuth2Server from '@node-oauth/oauth2-server';
import { isMcpEnabled } from '@/lib/mcp/config';
import { createTokenServer } from '@/lib/mcp/connections';
import { clientIp, isRateLimited, json, logMcp, notFound, readForm, tooManyRequests } from '@/lib/mcp/http';

export const dynamic = 'force-dynamic';

/** Swaps a one-time code, or a refresh token, for new tokens. */
export async function POST(request: Request) {
  if (!isMcpEnabled()) return notFound();
  if (isRateLimited(`token:${clientIp(request.headers)}`, 60)) return tooManyRequests();

  const form = await readForm(request);
  if (!form) return json({ error: 'invalid_request' }, 400);

  const { resource, ...body } = form;
  delete body.scope; // there is one scope, fixed when the owner approved

  const oauthRequest = new OAuth2Server.Request({
    method: 'POST',
    query: {},
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': '1', // the library only looks for a body when this is set
    },
    body,
  });
  const oauthResponse = new OAuth2Server.Response();
  const details = { grant: body.grant_type?.slice(0, 30), client: body.client_id?.slice(0, 100) };

  try {
    await createTokenServer(resource).token(oauthRequest, oauthResponse);
  } catch (error) {
    const status = oauthResponse.status ?? 500;
    if (status >= 500) {
      console.error('[mcp] token request failed:', error);
      return json({ error: 'server_error' }, 500);
    }
    logMcp('token refused', { ...details, reason: (error as Error).message });
    return json(oauthResponse.body, status);
  }
  logMcp('token issued', details);
  return json(oauthResponse.body);
}
