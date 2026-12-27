import { createHmac, timingSafeEqual } from 'node:crypto';
import { ClientUnavailableError, getMcpClient, McpClient } from '@/lib/mcp/clients';
import { getMcpTarget, issuer, McpAccess, McpLeague, SCOPES } from '@/lib/mcp/config';

export interface AuthorizationRequest {
  client: McpClient;
  league: McpLeague;
  access: McpAccess;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
}

export type AuthorizationCheck =
  | { ok: true; request: AuthorizationRequest }
  /** Not safe to send the person anywhere: show the message here. */
  | { ok: false; message: string }
  /** The return address is verified, so report the error to the assistant. */
  | { ok: false; redirectTo: string; reason: string };

/** Builds the address that returns to the assistant. Always includes `iss` (RFC 9207). */
export function callbackUrl(
  redirectUri: string,
  state: string | undefined,
  params: Record<string, string>
): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  if (state !== undefined) url.searchParams.set('state', state);
  url.searchParams.set('iss', issuer());
  return url.href;
}

/** Checks an assistant's request for access before anything is shown or approved. */
export async function checkAuthorizationRequest(
  params: Record<string, string | string[] | undefined>
): Promise<AuthorizationCheck> {
  const invalid = 'This connection link is not valid. Go back to your assistant and try again.';

  const get = (name: string) => params[name] as string | undefined;
  if (Object.values(params).some(Array.isArray)) return { ok: false, message: invalid };

  // Until the client and its return address are verified, errors stay on this page
  let client: McpClient | null;
  try {
    client = await getMcpClient(get('client_id') ?? '');
  } catch (error) {
    if (!(error instanceof ClientUnavailableError)) throw error;
    console.error(`[mcp] ${error.message}`);
    return {
      ok: false,
      message: 'We could not confirm which assistant is asking. Please try again in a minute.',
    };
  }
  if (!client) {
    return { ok: false, message: 'Only Claude and ChatGPT can be connected to a league.' };
  }
  const redirectUri = get('redirect_uri');
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    return { ok: false, message: invalid };
  }

  const state = get('state');
  if (state && state.length > 4096) return { ok: false, message: invalid };

  const fail = (error: string, description: string): AuthorizationCheck => ({
    ok: false,
    reason: error,
    redirectTo: callbackUrl(redirectUri, state, { error, error_description: description }),
  });

  if (get('response_type') !== 'code') {
    return fail('unsupported_response_type', 'Only the code response type is supported');
  }
  const codeChallenge = get('code_challenge');
  if (get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(codeChallenge ?? '')) {
    return fail('invalid_request', 'PKCE with S256 is required');
  }
  const target = await getMcpTarget(get('resource') ?? '');
  if (!target) {
    return fail('invalid_target', 'The resource parameter must be a league address');
  }
  // The address decides what is granted. Other scopes are ignored rather than refused
  const scope = get('scope');
  const available = SCOPES[target.access];
  if (scope && !scope.split(' ').some((s) => available.includes(s))) {
    return fail('invalid_scope', `The available scopes are ${available.join(' ')}`);
  }

  return {
    ok: true,
    request: { client, ...target, redirectUri, codeChallenge: codeChallenge!, state },
  };
}

// ---------------------------------------------------------------------------
// Signed forms: proof that this site showed this page to this person. The value
// is bound to the account and to everything being approved, so another site can
// neither forge an approval nor swap its details.
// ---------------------------------------------------------------------------

const FORM_MINUTES = 10;

function sign(payload: string): Buffer {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error('NEXTAUTH_SECRET is not set');
  return createHmac('sha256', secret).update(`mcp-form:${payload}`).digest();
}

export function signForm<T extends object>(purpose: string, uid: string, data: T): string {
  const payload = Buffer.from(
    JSON.stringify({ purpose, uid, data, expiresAt: Date.now() + FORM_MINUTES * 60_000 })
  ).toString('base64url');
  return `${payload}.${sign(payload).toString('base64url')}`;
}

export function verifyForm<T extends object>(
  purpose: string,
  uid: string,
  value: string | undefined
): T | null {
  const [payload, signature, ...rest] = (value ?? '').split('.');
  if (!payload || !signature || rest.length) return null;

  const expected = sign(payload);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  const form = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  if (form.purpose !== purpose || form.uid !== uid || form.expiresAt < Date.now()) return null;
  return form.data as T;
}

/** Second check against forged submissions: the browser must say it came from us. */
export function isSameOrigin(request: Request): boolean {
  return request.headers.get('origin') === issuer();
}

/** What the approval form carries from the consent page to the approve endpoint. */
export interface ApprovalForm {
  clientId: string;
  leagueId: number;
  access: McpAccess;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
}
