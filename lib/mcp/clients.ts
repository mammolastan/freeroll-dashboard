import { readText } from '@/lib/mcp/http';

/**
 * Which assistants may ask for access.
 *
 * Claude and ChatGPT both identify themselves with a "Client ID Metadata
 * Document": their client_id is an https address they host, listing their name
 * and the exact addresses we may send people back to. That replaces open client
 * registration, so there is no endpoint where a stranger can register an app.
 *
 * Only documents under these prefixes are ever fetched. That keeps look-alike
 * apps out and stops the server being used to fetch arbitrary addresses.
 * Claude Code is left out on purpose: it returns to a localhost address that any
 * program on the person's computer could claim.
 */
const TRUSTED_CLIENTS = [
  {
    name: 'Claude',
    idPrefix: 'https://claude.ai/oauth/',
    redirectOrigins: ['https://claude.ai', 'https://claude.com'],
  },
  {
    name: 'ChatGPT',
    idPrefix: 'https://chatgpt.com/oauth/',
    redirectOrigins: ['https://chatgpt.com'],
  },
];

export interface McpClient {
  id: string;
  name: string;
  redirectUris: string[];
}

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { client: McpClient; expiresAt: number }>();

/** Thrown when a trusted assistant's document couldn't be read: worth retrying. */
export class ClientUnavailableError extends Error {}

export async function getMcpClient(clientId: string): Promise<McpClient | null> {
  const trusted = TRUSTED_CLIENTS.find((c) => clientId.startsWith(c.idPrefix));
  if (!trusted || clientId.length > 500) return null;

  // Reject "..", queries, fragments and anything else that isn't already a plain URL
  const url = URL.canParse(clientId) ? new URL(clientId) : null;
  if (!url || url.href !== clientId || url.search || url.hash) return null;
  if (!/^[\w./-]+$/.test(url.pathname)) return null;

  const cached = cache.get(clientId);
  if (cached && cached.expiresAt > Date.now()) return cached.client;

  let document: { client_id?: unknown; redirect_uris?: unknown };
  try {
    const response = await fetch(clientId, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    document = JSON.parse((await readText(response, 64 * 1024)) ?? '');
  } catch (error) {
    throw new ClientUnavailableError(
      `Could not read ${trusted.name}'s identity document: ${(error as Error).message}`
    );
  }

  if (document?.client_id !== clientId || !Array.isArray(document.redirect_uris)) return null;

  const client: McpClient = {
    id: clientId,
    name: trusted.name, // ours, not the document's: it can't claim to be someone else
    redirectUris: document.redirect_uris.filter(
      (uri): uri is string =>
        typeof uri === 'string' &&
        uri.length <= 500 &&
        URL.canParse(uri) &&
        trusted.redirectOrigins.includes(new URL(uri).origin)
    ),
  };

  if (cache.size >= 100) cache.clear();
  cache.set(clientId, { client, expiresAt: Date.now() + CACHE_MS });
  return client;
}
