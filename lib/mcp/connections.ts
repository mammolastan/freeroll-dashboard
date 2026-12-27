import { createHash, randomBytes } from 'node:crypto';
import OAuth2Server from '@node-oauth/oauth2-server';
import { prisma } from '@/lib/prisma';
import { logMcp } from '@/lib/mcp/http';
import {
  ACCESS_TOKEN_SECONDS,
  accessOf,
  APPROVED_ACCESS,
  CODE_SECONDS,
  getMcpLeague,
  getMcpTarget,
  mayConnect,
  McpAccess,
  McpLeague,
  REFRESH_TOKEN_SECONDS,
  SCOPES,
} from '@/lib/mcp/config';

/** Codes and tokens are 256 random bits, so a plain SHA-256 is a safe way to store them. */
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
const newSecret = (prefix: string) => `${prefix}_${randomBytes(32).toString('base64url')}`;
const inSeconds = (seconds: number) => new Date(Date.now() + seconds * 1000);

/** Records the person's approval and returns the one-time code for the assistant. */
export async function createConnection(approval: {
  playerUid: string;
  leagueId: number;
  access: McpAccess;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
}): Promise<string> {
  // Drop this person's earlier approvals that were never completed
  await prisma.mcpConnection.deleteMany({
    where: {
      player_uid: approval.playerUid,
      code_used_at: null,
      code_expires_at: { lt: new Date() },
    },
  });

  const code = newSecret('obl_code');
  await prisma.mcpConnection.create({
    data: {
      player_uid: approval.playerUid,
      league_id: approval.leagueId,
      client_id: approval.clientId,
      client_name: approval.clientName,
      redirect_uri: approval.redirectUri,
      scope: APPROVED_ACCESS[approval.access],
      code_hash: hash(code),
      code_challenge: approval.codeChallenge,
      code_expires_at: inSeconds(CODE_SECONDS),
    },
  });
  return code;
}

/** Ends a connection for good: its access and refresh tokens stop working at once. */
export async function revokeConnection(id: string, reason: string): Promise<void> {
  const { count } = await prisma.mcpConnection.updateMany({
    where: { id, revoked_at: null },
    data: { revoked_at: new Date() },
  });
  if (count) logMcp('connection ended', { reason, connection: id });
}

interface ConnectionRow {
  id: string;
  player_uid: string;
  league_id: number;
  scope: string;
  revoked_at: Date | null;
}

interface Usable {
  league: McpLeague;
  access: McpAccess;
}

/**
 * What this connection may read right now, or null. Checked on every use: the
 * league must still be switched on, the person must still be its owner (or, for
 * their own results, still have Stats Plus), and they must have approved
 * everything the tools share today. Someone who lost that, or approved less, is
 * disconnected for good and has to approve again.
 */
async function getUsable(connection: ConnectionRow): Promise<Usable | null> {
  if (connection.revoked_at) return null;
  const league = await getMcpLeague({ id: connection.league_id });
  if (!league) return null;
  const access = accessOf(connection.scope);
  if (connection.scope !== APPROVED_ACCESS[access]) {
    await revokeConnection(connection.id, 'approved before more was shared');
    return null;
  }
  const allowed = await mayConnect(access, connection.player_uid, league);
  if (allowed === 'no') {
    await revokeConnection(connection.id, access === 'owner' ? 'no longer league owner' : 'no longer has Stats Plus');
  }
  return allowed === 'yes' ? { league, access } : null;
}

export interface VerifiedAccess {
  connectionId: string;
  clientId: string;
  /** The assistant's name as stored at approval, e.g. Claude */
  clientName: string;
  /** The person who approved the connection */
  playerUid: string;
  league: McpLeague;
  expiresAt: Date;
}

/** Checks an access token presented at one of `leagueSlug`'s two addresses. */
export async function verifyAccessToken(
  token: string,
  leagueSlug: string,
  access: McpAccess
): Promise<VerifiedAccess | null> {
  const row = await prisma.mcpToken.findUnique({
    where: { token_hash: hash(token) },
    include: { connection: true },
  });
  if (!row || row.kind !== 'access' || row.expires_at <= new Date()) return null;

  const usable = await getUsable(row.connection);
  if (!usable || usable.league.slug !== leagueSlug || usable.access !== access) return null;

  await prisma.mcpConnection.updateMany({
    where: { id: row.connection_id },
    data: { last_used_at: new Date() },
  });
  return {
    connectionId: row.connection_id,
    clientId: row.connection.client_id,
    clientName: row.connection.client_name,
    playerUid: row.connection.player_uid,
    league: usable.league,
    expiresAt: row.expires_at,
  };
}

/** RFC 7009: an assistant hands back either of its tokens to end the connection. */
export async function revokeByToken(token: string, clientId: string): Promise<void> {
  const row = await prisma.mcpToken.findUnique({
    where: { token_hash: hash(token) },
    include: { connection: { select: { client_id: true } } },
  });
  if (row && row.connection.client_id === clientId) {
    await revokeConnection(row.connection_id, 'assistant signed out');
  }
}

/**
 * Connects the OAuth library to our tables for one token request. The library
 * owns the protocol rules (PKCE, client and redirect matching, expiry, rotation,
 * error codes); this decides what is stored and who may still have access.
 *
 * Codes and refresh tokens work once. Seeing one again means a copy leaked, so
 * the whole connection ends, as OAuth 2.1 recommends.
 */
export function createTokenServer(resource: string | undefined): OAuth2Server {
  const checkResource = async ({ league, access }: Usable) => {
    // Optional here (the code is already tied to a league and kind), but it must not disagree
    if (resource === undefined) return;
    const target = await getMcpTarget(resource);
    if (target?.league.id !== league.id || target.access !== access) {
      throw new OAuth2Server.OAuthError('The resource does not match this connection', {
        code: 400,
        name: 'invalid_target',
      });
    }
  };
  const clientOf = (id: string) => ({ id, grants: ['authorization_code', 'refresh_token'] });

  return new OAuth2Server({
    accessTokenLifetime: ACCESS_TOKEN_SECONDS,
    refreshTokenLifetime: REFRESH_TOKEN_SECONDS,
    requireClientAuthentication: { authorization_code: false, refresh_token: false },
    requirePKCE: true,
    model: {
      // Public clients: the id is only compared with the one stored at approval
      getClient: async (clientId: string) => clientOf(clientId),
      // Required by the library's types for features we don't use
      getAccessToken: async () => null,
      saveAuthorizationCode: async () => null,

      getAuthorizationCode: async (code: string) => {
        const connection = await prisma.mcpConnection.findUnique({
          where: { code_hash: hash(code) },
        });
        if (!connection) return null;
        if (connection.code_used_at) {
          await revokeConnection(connection.id, 'sign-in code used twice');
          return null;
        }
        const usable = await getUsable(connection);
        if (!usable) return null;
        await checkResource(usable);
        return {
          authorizationCode: code,
          expiresAt: connection.code_expires_at,
          redirectUri: connection.redirect_uri,
          scope: SCOPES[usable.access],
          codeChallenge: connection.code_challenge,
          codeChallengeMethod: 'S256',
          client: clientOf(connection.client_id),
          user: { connectionId: connection.id },
        };
      },

      revokeAuthorizationCode: async (code) => {
        const { count } = await prisma.mcpConnection.updateMany({
          where: { id: code.user.connectionId, code_used_at: null, revoked_at: null },
          data: { code_used_at: new Date() },
        });
        if (!count) await revokeConnection(code.user.connectionId, 'sign-in code used twice');
        return count === 1;
      },

      getRefreshToken: async (refreshToken: string) => {
        const row = await prisma.mcpToken.findUnique({
          where: { token_hash: hash(refreshToken) },
          include: { connection: true },
        });
        if (!row || row.kind !== 'refresh') return null;
        if (row.used_at) {
          await revokeConnection(row.connection_id, 'refresh token used twice');
          return null;
        }
        const usable = await getUsable(row.connection);
        if (!usable) return null;
        await checkResource(usable);
        return {
          refreshToken,
          refreshTokenExpiresAt: row.expires_at,
          scope: SCOPES[usable.access],
          client: clientOf(row.connection.client_id),
          user: { connectionId: row.connection_id },
        };
      },

      revokeToken: async (token) => {
        const { count } = await prisma.mcpToken.updateMany({
          where: { token_hash: hash(token.refreshToken), used_at: null },
          data: { used_at: new Date() },
        });
        if (!count) await revokeConnection(token.user.connectionId, 'refresh token used twice');
        return count === 1;
      },

      generateAccessToken: async () => newSecret('obl_at'),
      generateRefreshToken: async () => newSecret('obl_rt'),

      saveToken: async (token, client, user) => {
        const connection_id = user.connectionId as string;
        await prisma.$transaction([
          prisma.mcpToken.deleteMany({
            where: { connection_id, expires_at: { lt: new Date() } },
          }),
          prisma.mcpToken.createMany({
            data: [
              {
                connection_id,
                kind: 'access',
                token_hash: hash(token.accessToken),
                expires_at: token.accessTokenExpiresAt!,
              },
              {
                connection_id,
                kind: 'refresh',
                token_hash: hash(token.refreshToken!),
                expires_at: token.refreshTokenExpiresAt!,
              },
            ],
          }),
        ]);
        return { ...token, client, user } as OAuth2Server.Token;
      },
    } satisfies OAuth2Server.AuthorizationCodeModel & OAuth2Server.RefreshTokenModel,
  });
}
