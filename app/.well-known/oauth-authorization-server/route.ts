import { isMcpEnabled, issuer, oauthUrls, SCOPES } from '@/lib/mcp/config';
import { json, notFound } from '@/lib/mcp/http';

export const dynamic = 'force-dynamic';

/** Tells an assistant how to sign someone in here (RFC 8414). */
export async function GET() {
  if (!isMcpEnabled()) return notFound();
  const urls = oauthUrls();
  return json({
    issuer: issuer(),
    authorization_endpoint: urls.authorize,
    token_endpoint: urls.token,
    revocation_endpoint: urls.revoke,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [...SCOPES.owner, ...SCOPES.player],
    // Claude and ChatGPT identify themselves by document, so no registration endpoint
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
}
