// End-to-end test of connecting Claude or ChatGPT to a league.
//
//   npm run build && npm run build:server && npm run test:mcp
//
// Starts the built site twice on this computer (feature on, feature off) with a
// throwaway database and made-up accounts. Needs internet access: the site reads
// the identity documents Claude and ChatGPT really publish.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import bcrypt from 'bcryptjs';
import { createTestDatabase } from './database.mjs';

const ON = 'http://localhost:3107';
const OFF = 'http://localhost:3108';
const root = path.resolve(import.meta.dirname, '../..');

const CLAUDE = {
  id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  redirect: 'https://claude.ai/api/mcp/auth_callback',
};
const CHATGPT = {
  id: 'https://chatgpt.com/oauth/client.json',
  redirect: 'https://chatgpt.com/connector_platform_oauth_redirect',
};
const ACES = `${ON}/api/mcp/aces`;
const KINGS = `${ON}/api/mcp/kings`;

let db, dir, password;
let serverLog = '';
const servers = [];

// Every request gets its own address so the rate limits only bite when a test wants them to
const randomIp = () => `test-${randomBytes(6).toString('hex')}`;
const request = (url, options = {}) =>
  fetch(url, {
    redirect: 'manual',
    ...options,
    headers: { 'cf-connecting-ip': randomIp(), ...options.headers },
  });

async function startServer(origin, enabledLeagues) {
  const child = spawn(
    process.execPath,
    ['--import', path.join(root, 'tests/mcp/preload.mjs'), 'dist/server.mjs'],
    {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        PORT: new URL(origin).port,
        HOSTNAME: 'localhost',
        NEXTAUTH_URL: origin,
        NEXTAUTH_SECRET: randomBytes(32).toString('hex'),
        MCP_TEST_DB: dir,
        DATABASE_URL: 'mysql://none:none@127.0.0.1:1/none', // never used; proves nothing real is
        ...(enabledLeagues && { MCP_ENABLED_LEAGUES: enabledLeagues }),
      },
    }
  );
  child.stdout.on('data', (data) => (serverLog += data));
  child.stderr.on('data', (data) => (serverLog += data));
  servers.push(child);
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${origin}/api/auth/csrf/`).then((r) => r.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Server did not start:\n${serverLog}`);
}

const people = {
  owner: { uid: 'u-owner', league_id: 1, email: 'owner@example.test' },
  admin: { uid: 'u-admin', league_id: 1, email: 'admin@example.test' },
  player: { uid: 'u-player', league_id: 1, email: 'player@example.test' },
  kingsOwner: { uid: 'u-kings', league_id: 2, email: 'kings@example.test' },
  // Holds an owner role in league 1 but the account belongs to league 2
  outsider: { uid: 'u-outsider', league_id: 2, email: 'outsider@example.test' },
};

before(async () => {
  ({ dir, db } = await createTestDatabase());
  password = randomBytes(12).toString('hex');
  const password_hash = await bcrypt.hash(password, 4);

  await db.leagues.createMany({
    data: [
      {
        id: 1,
        name: 'Aces League',
        slug: 'aces',
        league_settings: JSON.stringify({
          timezone: 'America/Chicago',
          leagueName: 'stale name',
          enabledBadgeIds: ['hidden-badge'],
          retiredSecretKey: 'retired-value',
          gameDefaults: { defaultStartPoints: 5, retiredGameKey: 'retired-value' },
          tvScreenSettings: { tdChatRotationSeconds: 99 },
        }),
      },
      { id: 2, name: 'Kings League', slug: 'kings' },
      { id: 3, name: 'Not Enabled', slug: 'queens' },
    ],
  });
  await db.players_v2.createMany({
    data: Object.values(people).map((p) => ({ ...p, first_name: p.uid, password_hash })),
  });
  await db.league_roles.createMany({
    data: [
      { league_id: 1, player_uid: 'u-owner', role: 'owner' },
      { league_id: 1, player_uid: 'u-admin', role: 'admin' },
      { league_id: 1, player_uid: 'u-outsider', role: 'owner' },
      { league_id: 2, player_uid: 'u-kings', role: 'owner' },
    ],
  });
  await Promise.all([startServer(ON, 'aces, kings,no-such-league'), startServer(OFF, undefined)]);
});

after(async () => {
  for (const server of servers) server.kill();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- helpers

/** Signs in through the site's real login and returns the session cookie. */
async function login(who, leagueSlug = 'aces') {
  const csrf = await request(`${ON}/api/auth/csrf/`);
  const { csrfToken } = await csrf.json();
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const response = await request(`${ON}/api/auth/callback/credentials/`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrfToken, email: who.email, password, leagueSlug, json: 'true' }),
  });
  const session = response.headers.getSetCookie().find((c) => c.includes('session-token='));
  assert.ok(session, 'login failed');
  return session.split(';')[0];
}

function newPkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

function authorizeUrl(challenge, { client = CLAUDE, resource = ACES, ...overrides } = {}) {
  const params = {
    response_type: 'code',
    client_id: client.id,
    redirect_uri: client.redirect,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: 'league:read',
    state: 'state +/=&?',
    resource,
    ...overrides,
  };
  for (const key of Object.keys(params)) if (params[key] === undefined) delete params[key];
  return `${ON}/oauth/authorize/?${new URLSearchParams(params)}`;
}

const hiddenValue = (html) => /name="request" value="([^"]+)"/.exec(html)?.[1];

const submit = (action, cookie, fields, headers = { origin: ON }) =>
  request(`${ON}/api/oauth/${action}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie, ...headers },
    body: new URLSearchParams(fields),
  });

/** Opens the consent page as `cookie` and clicks Allow. */
async function approve(cookie, challenge, options) {
  const page = await request(authorizeUrl(challenge, options), { headers: { cookie } });
  assert.equal(page.status, 200);
  const value = hiddenValue(await page.text());
  assert.ok(value, 'no approval form on the page');
  const response = await submit('approve', cookie, { request: value, decision: 'allow' });
  assert.equal(response.status, 303);
  return new URL(response.headers.get('location'));
}

const tokenRequest = (fields) =>
  request(`${ON}/api/oauth/token/`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  });

const exchange = (code, verifier, { client = CLAUDE, resource = ACES, ...overrides } = {}) =>
  tokenRequest({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id: client.id,
    redirect_uri: client.redirect,
    resource,
    ...overrides,
  });

const refresh = (refresh_token, overrides = {}) =>
  tokenRequest({ grant_type: 'refresh_token', refresh_token, client_id: CLAUDE.id, ...overrides });

/** The whole sign-in, ending with tokens. */
async function connect(who = people.owner, options = {}, leagueSlug = 'aces') {
  const { verifier, challenge } = newPkce();
  const callback = await approve(await login(who, leagueSlug), challenge, options);
  const response = await exchange(callback.searchParams.get('code'), verifier, options);
  assert.equal(response.status, 200);
  return response.json();
}

const callTool = (url, token, headers = {}) =>
  request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token && { authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_league_config', arguments: {} },
    }),
  });

async function assertRefused(response, error) {
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, error);
}

async function assertSignInRequired(response) {
  assert.equal(response.status, 401);
  assert.match(response.headers.get('www-authenticate'), /^Bearer .*resource_metadata="http/);
}

// ------------------------------------------------------------- it works

for (const [name, client, mode] of [
  ['Claude (older protocol)', CLAUDE, 'legacy'],
  ['ChatGPT (2026-07-28 protocol)', CHATGPT, { pin: '2026-07-28' }],
]) {
  test(`${name}: the official MCP client signs in and calls the tool`, async () => {
    const cookie = await login(people.owner);
    const saved = {};
    const provider = {
      redirectUrl: client.redirect,
      clientMetadataUrl: client.id,
      clientMetadata: { client_name: name, redirect_uris: [client.redirect] },
      state: () => 'abc123',
      clientInformation: () => saved.client,
      saveClientInformation: (value) => void (saved.client = value),
      tokens: () => saved.tokens,
      saveTokens: (value) => void (saved.tokens = value),
      saveCodeVerifier: (value) => void (saved.verifier = value),
      codeVerifier: () => saved.verifier,
      redirectToAuthorization: (url) => void (saved.authorizeUrl = url),
    };
    const newClient = () =>
      new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });

    // Starting from only the league address, as an owner pasting it would
    const transport = new StreamableHTTPClientTransport(new URL(ACES), { authProvider: provider });
    await assert.rejects(newClient().connect(transport), { name: 'UnauthorizedError' });
    assert.equal(saved.client.client_id, client.id, 'should use its published identity');
    assert.equal(saved.authorizeUrl.searchParams.get('resource'), ACES);

    const page = await request(saved.authorizeUrl, { headers: { cookie } });
    const html = await page.text();
    assert.match(html, new RegExp(`Connect ${name.split(' ')[0]} to Aces League\\?`));
    const approval = await submit('approve', cookie, {
      request: hiddenValue(html),
      decision: 'allow',
    });
    const callback = new URL(approval.headers.get('location'));
    assert.equal(callback.origin + callback.pathname, client.redirect);
    await transport.finishAuth(callback.searchParams);

    const mcp = newClient();
    await mcp.connect(
      new StreamableHTTPClientTransport(new URL(ACES), { authProvider: provider })
    );
    const { tools } = await mcp.listTools();
    assert.deepEqual(tools.map((t) => t.name), ['get_league_config']);
    assert.equal(tools[0].annotations.readOnlyHint, true);

    const result = await mcp.callTool({ name: 'get_league_config', arguments: {} });
    assert.equal(result.structuredContent.leagueName, 'Aces League');
    assert.equal(result.structuredContent.timezone, 'America/Chicago');
    assert.equal(result.structuredContent.gameDefaults.defaultStartPoints, 5);
    await mcp.close();
  });
}

test('the tool leaves out retired keys, inactive settings and player data', async () => {
  const { access_token } = await connect();
  const text = await (await callTool(ACES, access_token)).text();
  for (const hidden of ['retired', 'hidden-badge', 'enabledBadge', 'stale name', 'tdChat', 'u-owner', '@'])
    assert.ok(!text.includes(hidden), `should not contain ${hidden}`);
});

test('advertised addresses answer directly, agree with each other and are never cached', async () => {
  const challenge = (await callTool(ACES)).headers.get('www-authenticate');
  const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)[1];
  assert.match(challenge, /scope="league:read"/);

  const resource = await request(metadataUrl);
  assert.equal(resource.status, 200);
  assert.equal(resource.headers.get('cache-control'), 'no-store');
  const resourceBody = await resource.json();
  assert.equal(resourceBody.resource, ACES);
  assert.deepEqual(resourceBody.authorization_servers, [ON]);

  const server = await request(`${ON}/.well-known/oauth-authorization-server`);
  assert.equal(server.status, 200);
  assert.equal(server.headers.get('cache-control'), 'no-store');
  const metadata = await server.json();
  assert.equal(metadata.issuer, ON);
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
  assert.equal(metadata.client_id_metadata_document_supported, true);

  const { challenge: pkce } = newPkce();
  const page = await request(authorizeUrl(pkce), { headers: { cookie: await login(people.owner) } });
  assert.ok(authorizeUrl(pkce).startsWith(metadata.authorization_endpoint));
  assert.match(page.headers.get('cache-control'), /no-store/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal(page.headers.get('content-security-policy'), "frame-ancestors 'none'");

  for (const url of [metadata.token_endpoint, metadata.revocation_endpoint]) {
    const response = await request(url, { method: 'POST' });
    assert.equal(response.status, 400);
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
  for (const url of [ACES, `${ACES}/`]) {
    const response = await callTool(url);
    assert.equal(response.status, 401, 'must not redirect');
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
});

test('refresh tokens rotate, and reusing an old one ends the connection', async () => {
  const first = await connect();
  assert.equal(first.token_type, 'Bearer');
  assert.equal(first.scope, 'league:read');
  const second = await (await refresh(first.refresh_token)).json();
  assert.notEqual(second.refresh_token, first.refresh_token);
  assert.equal((await callTool(ACES, second.access_token)).status, 200);

  await assertRefused(await refresh(first.refresh_token), 'invalid_grant');
  await assertSignInRequired(await callTool(ACES, second.access_token));
  await assertRefused(await refresh(second.refresh_token), 'invalid_grant');
});

test('a refresh token sent twice at the same moment is only accepted once', async () => {
  const { refresh_token } = await connect();
  const statuses = await Promise.all([1, 2, 3].map(() => refresh(refresh_token).then((r) => r.status)));
  assert.ok(statuses.filter((s) => s === 200).length <= 1, statuses.join());
});

test('codes and tokens are stored only as hashes and never logged', async () => {
  const { verifier, challenge } = newPkce();
  const code = (await approve(await login(people.owner), challenge)).searchParams.get('code');
  const tokens = await (await exchange(code, verifier)).json();
  const stored = JSON.stringify([await db.mcpConnection.findMany(), await db.mcpToken.findMany()]);
  for (const secret of [code, verifier, tokens.access_token, tokens.refresh_token, 'state +/=&?']) {
    assert.ok(!stored.includes(secret), 'secret found in the database');
    assert.ok(!serverLog.includes(secret), 'secret found in the log');
  }
});

// ------------------------------------------------------------- refusals

test('no token, or a made-up one', async () => {
  await assertSignInRequired(await callTool(ACES));
  const response = await callTool(ACES, 'obl_at_made-up');
  await assertSignInRequired(response);
  assert.match(response.headers.get('www-authenticate'), /error="invalid_token"/);
});

test('expired access and refresh tokens', async () => {
  const { access_token, refresh_token } = await connect();
  const id = (await db.mcpConnection.findFirst({ orderBy: { created_at: 'desc' } })).id;
  await db.mcpToken.updateMany({
    where: { connection_id: id },
    data: { expires_at: new Date(Date.now() - 1000) },
  });
  await assertSignInRequired(await callTool(ACES, access_token));
  await assertRefused(await refresh(refresh_token), 'invalid_grant');
});

test('a refresh token does not work as an access token', async () => {
  const { refresh_token } = await connect();
  await assertSignInRequired(await callTool(ACES, refresh_token));
});

test('revoked by the assistant', async () => {
  const { access_token, refresh_token } = await connect();
  const revoke = (client_id) =>
    request(`${ON}/api/oauth/revoke/`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: refresh_token, client_id }),
    });
  await revoke(CHATGPT.id); // another assistant cannot end this connection
  assert.equal((await callTool(ACES, access_token)).status, 200);
  assert.equal((await revoke(CLAUDE.id)).status, 200);
  await assertSignInRequired(await callTool(ACES, access_token));
  await assertRefused(await refresh(refresh_token), 'invalid_grant');
});

test('disconnected by the owner on the connected assistants page', async () => {
  await db.mcpConnection.deleteMany();
  const { access_token } = await connect();
  const cookie = await login(people.owner);
  const page = await request(`${ON}/oauth/connections/`, { headers: { cookie } });
  const value = hiddenValue(await page.text());
  assert.equal((await submit('disconnect', await login(people.admin), { request: value })).status, 403);
  assert.equal((await submit('disconnect', cookie, { request: value }, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await callTool(ACES, access_token)).status, 200);
  assert.equal((await submit('disconnect', cookie, { request: value })).status, 303);
  await assertSignInRequired(await callTool(ACES, access_token));
});

test("another league's token", async () => {
  const { access_token } = await connect();
  await assertSignInRequired(await callTool(KINGS, access_token));
  const kings = await connect(people.kingsOwner, { resource: KINGS }, 'kings');
  await assertSignInRequired(await callTool(ACES, kings.access_token));
  assert.equal((await callTool(KINGS, kings.access_token)).status, 200);
});

test('a code cannot be exchanged for a different league', async () => {
  const { verifier, challenge } = newPkce();
  const callback = await approve(await login(people.owner), challenge);
  await assertRefused(
    await exchange(callback.searchParams.get('code'), verifier, { resource: KINGS }),
    'invalid_target'
  );
});

test('anyone who is not an owner in that league sees no Allow button', async () => {
  for (const who of [people.admin, people.player, people.kingsOwner, people.outsider]) {
    const cookie = await login(who, who.league_id === 1 ? 'aces' : 'kings');
    const page = await request(authorizeUrl(newPkce().challenge), { headers: { cookie } });
    const html = await page.text();
    assert.match(html, /Owner account needed/, who.uid);
    assert.equal(hiddenValue(html), undefined, who.uid);
  }
});

test('an owner whose role is removed loses access, and must reconnect if it returns', async () => {
  const { access_token, refresh_token } = await connect();
  const cookie = await login(people.owner);
  const { challenge } = newPkce();
  const html = await (await request(authorizeUrl(challenge), { headers: { cookie } })).text();
  const where = { unique_member: { league_id: 1, player_uid: 'u-owner' } };

  await db.league_roles.update({ where, data: { role: 'admin' } });
  try {
    await assertSignInRequired(await callTool(ACES, access_token));
    await assertRefused(await refresh(refresh_token), 'invalid_grant');
    // Even with the Allow button already on screen
    const response = await submit('approve', cookie, { request: hiddenValue(html), decision: 'allow' });
    assert.match(response.headers.get('location'), /error=access_denied/);
  } finally {
    await db.league_roles.update({ where, data: { role: 'owner' } });
  }
  await assertSignInRequired(await callTool(ACES, access_token));
});

test('role removed between approval and the code exchange', async () => {
  const { verifier, challenge } = newPkce();
  const callback = await approve(await login(people.owner), challenge);
  const where = { unique_member: { league_id: 1, player_uid: 'u-owner' } };
  await db.league_roles.delete({ where });
  try {
    await assertRefused(await exchange(callback.searchParams.get('code'), verifier), 'invalid_grant');
  } finally {
    await db.league_roles.create({ data: { league_id: 1, player_uid: 'u-owner', role: 'owner' } });
  }
});

test('a reused code is refused and ends the connection it created', async () => {
  const { verifier, challenge } = newPkce();
  const code = (await approve(await login(people.owner), challenge)).searchParams.get('code');
  const { access_token } = await (await exchange(code, verifier)).json();
  assert.equal((await callTool(ACES, access_token)).status, 200);
  await assertRefused(await exchange(code, verifier), 'invalid_grant');
  await assertSignInRequired(await callTool(ACES, access_token));
});

test('an expired code, another client, or another return address', async () => {
  const cookie = await login(people.owner);
  const newCode = async () => {
    const { verifier, challenge } = newPkce();
    return [(await approve(cookie, challenge)).searchParams.get('code'), verifier];
  };
  const [late, lateVerifier] = await newCode();
  await db.mcpConnection.updateMany({
    where: { code_used_at: null },
    data: { code_expires_at: new Date(Date.now() - 1000) },
  });
  await assertRefused(await exchange(late, lateVerifier), 'invalid_grant');
  await assertRefused(await exchange(...(await newCode()), { client_id: CHATGPT.id }), 'invalid_grant');
  const moved = await exchange(...(await newCode()), { redirect_uri: CHATGPT.redirect });
  assert.equal(moved.status, 400);
});

test('a wrong or missing PKCE verifier, which also burns the code', async () => {
  const cookie = await login(people.owner);
  const { verifier, challenge } = newPkce();
  const code = (await approve(cookie, challenge)).searchParams.get('code');
  await assertRefused(await exchange(code, newPkce().verifier), 'invalid_grant');
  await assertRefused(await exchange(code, verifier), 'invalid_grant');

  const second = (await approve(cookie, newPkce().challenge)).searchParams.get('code');
  const response = await tokenRequest({
    grant_type: 'authorization_code',
    code: second,
    client_id: CLAUDE.id,
    redirect_uri: CLAUDE.redirect,
  });
  assert.equal(response.status, 400);
});

test('requests without S256 PKCE, or for an unknown league, go back with an error', async () => {
  const cookie = await login(people.owner);
  for (const [overrides, error] of [
    [{ code_challenge: undefined }, 'invalid_request'],
    [{ code_challenge_method: 'plain' }, 'invalid_request'],
    [{ response_type: 'token' }, 'unsupported_response_type'],
    [{ scope: 'league:write' }, 'invalid_scope'],
    [{ resource: '' }, 'invalid_target'],
    [{ resource: `${ON}/api/mcp/queens` }, 'invalid_target'],
    [{ resource: 'https://evil.test/api/mcp/aces' }, 'invalid_target'],
  ]) {
    const response = await request(authorizeUrl(newPkce().challenge, overrides), { headers: { cookie } });
    const location = new URL(response.headers.get('location'));
    assert.equal(location.origin + location.pathname, CLAUDE.redirect);
    assert.equal(location.searchParams.get('error'), error);
    assert.equal(location.searchParams.get('iss'), ON);
    assert.equal(location.searchParams.get('state'), 'state +/=&?');
  }
});

test('unregistered return addresses and unknown assistants are never redirected to', async () => {
  const cookie = await login(people.owner);
  for (const overrides of [
    { redirect_uri: 'https://evil.test/callback' },
    { redirect_uri: `${CLAUDE.redirect}/` },
    { redirect_uri: `${CLAUDE.redirect}?x=1` },
    { redirect_uri: CHATGPT.redirect },
    { redirect_uri: undefined },
    { client_id: 'https://evil.test/oauth/client.json' },
    { client_id: 'https://claude.ai.evil.test/oauth/client' },
    { client_id: 'https://claude.ai/oauth/../redirect' },
    { client_id: undefined },
    // Claude Code returns to localhost, so it is deliberately not accepted
    {
      client_id: 'https://claude.ai/oauth/claude-code-client-metadata',
      redirect_uri: 'http://localhost/callback',
    },
  ]) {
    const response = await request(authorizeUrl(newPkce().challenge, overrides), { headers: { cookie } });
    assert.equal(response.status, 200, JSON.stringify(overrides));
    assert.match(await response.text(), /Can&#x27;t connect/);
  }
});

test('forged, altered or borrowed approvals', async () => {
  const cookie = await login(people.owner);
  const page = await request(authorizeUrl(newPkce().challenge), { headers: { cookie } });
  const value = hiddenValue(await page.text());
  const allow = { request: value, decision: 'allow' };

  assert.equal((await submit('approve', cookie, allow, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await submit('approve', cookie, allow, {})).status, 403);
  assert.equal((await submit('approve', cookie, { decision: 'allow' })).status, 403);
  assert.equal((await submit('approve', '', allow)).status, 403);
  assert.equal((await submit('approve', await login(people.admin), allow)).status, 403);

  const [payload, signature] = value.split('.');
  const data = JSON.parse(Buffer.from(payload, 'base64url'));
  data.data.leagueId = 2;
  const altered = `${Buffer.from(JSON.stringify(data)).toString('base64url')}.${signature}`;
  assert.equal((await submit('approve', cookie, { ...allow, request: altered })).status, 403);

  const cancelled = await submit('approve', cookie, { request: value, decision: 'cancel' });
  assert.match(cancelled.headers.get('location'), /error=access_denied/);
});

test('signed-out owners go to their league login and come back', async () => {
  const url = authorizeUrl(newPkce().challenge);
  const response = await request(url);
  const location = new URL(response.headers.get('location'), ON);
  assert.equal(location.origin, ON);
  assert.equal(location.pathname, '/l/aces/login/');
  assert.equal(new URL(location.searchParams.get('callbackUrl'), ON).href, url);
});

test('rate limits and unexpected websites', async () => {
  const headers = { 'cf-connecting-ip': 'same-visitor', 'content-type': 'application/x-www-form-urlencoded' };
  let last;
  for (let i = 0; i < 61; i++) last = await request(`${ON}/api/oauth/token/`, { method: 'POST', headers });
  assert.equal(last.status, 429);

  const { access_token } = await connect();
  assert.equal((await callTool(ACES, access_token, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await callTool(ACES, access_token, { origin: 'https://claude.ai' })).status, 200);
  for (let i = 0; i < 61; i++) last = await callTool(ACES, access_token);
  assert.equal(last.status, 429);
});

test('switched off: every address is a 404', async () => {
  const cookie = await login(people.owner);
  for (const [method, address] of [
    ['GET', '/.well-known/oauth-authorization-server'],
    ['GET', '/.well-known/oauth-protected-resource/api/mcp/aces'],
    ['POST', '/api/mcp/aces'],
    ['GET', '/api/mcp/aces'],
    ['POST', '/api/oauth/token/'],
    ['POST', '/api/oauth/revoke/'],
    ['POST', '/api/oauth/approve/'],
    ['POST', '/api/oauth/disconnect/'],
    ['GET', '/oauth/authorize/'],
    ['GET', '/oauth/connections/'],
  ]) {
    const response = await request(OFF + address, { method, headers: { cookie } });
    assert.equal(response.status, 404, `${method} ${address}`);
  }
  // A league that isn't listed looks exactly the same while the feature is on
  assert.equal((await callTool(`${ON}/api/mcp/queens`)).status, 404);
  assert.equal((await callTool(`${ON}/api/mcp/no-such-league`)).status, 404);
  assert.equal((await request(`${ON}/.well-known/oauth-protected-resource/api/mcp/queens`)).status, 404);
});
