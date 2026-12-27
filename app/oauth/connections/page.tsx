import { getServerSession } from 'next-auth';
import { notFound } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { signForm } from '@/lib/mcp/authorize';
import {
  accessOf,
  APPROVED_ACCESS,
  getMcpLeague,
  isLeagueOwner,
  isMcpEnabled,
  mayConnect,
  REFRESH_TOKEN_SECONDS,
  resourceUrl,
} from '@/lib/mcp/config';
import { AssistantCard } from '../AssistantCard';
import { ConnectSteps } from '../ConnectSteps';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Connected assistants', robots: { index: false } };

const formatDate = (date: Date) => date.toLocaleDateString('en-US', { dateStyle: 'medium' });

/** This account's league, if assistants can be connected to it, and what for. */
async function getOwnLeague(uid: string) {
  const player = await prisma.players_v2.findUnique({
    where: { uid },
    select: { league_id: true },
  });
  const league = player ? await getMcpLeague({ id: player.league_id }) : null;
  return {
    owned: league && (await isLeagueOwner(uid, league.id)) ? league : null,
    played: league && (await mayConnect('player', uid, league)) === 'yes' ? league : null,
  };
}

/** Where people find their addresses and see, and end, the connections they approved. */
export default async function ConnectionsPage() {
  if (!isMcpEnabled()) notFound();

  const session = await getServerSession(authOptions);
  const uid = session?.user?.uid;
  if (!uid) {
    return (
      <AssistantCard title="Connected assistants">
        <p>Sign in to your league first, then open this page again.</p>
      </AssistantCard>
    );
  }

  const connections = await prisma.mcpConnection.findMany({
    where: {
      player_uid: uid,
      revoked_at: null,
      code_used_at: { not: null },
      // A connection whose last refresh token has expired can no longer do anything
      tokens: {
        some: { kind: 'refresh', used_at: null, expires_at: { gt: new Date() } },
      },
    },
    orderBy: { created_at: 'desc' },
    select: {
      id: true,
      client_name: true,
      scope: true,
      created_at: true,
      last_used_at: true,
    },
  });
  const { owned: league, played } = await getOwnLeague(uid);

  return (
    <AssistantCard title="Connected assistants">
      {connections.length === 0 && <p className="text-center">No assistants are connected.</p>}
      <ul className="space-y-3">
        {connections.map((connection) => (
          <li
            key={connection.id}
            className="flex items-center justify-between gap-3 border border-gray-200 rounded-md p-3"
          >
            <div>
              <p className="font-medium text-gray-800">{connection.client_name}</p>
              <p className="text-sm">
                {accessOf(connection.scope) === 'owner' ? 'Helps you run the league' : 'Reads your own stats'}
              </p>
              <p className="text-sm">
                Connected {formatDate(connection.created_at)}
                {connection.last_used_at && `, last used ${formatDate(connection.last_used_at)}`}
              </p>
              {connection.scope !== APPROVED_ACCESS[accessOf(connection.scope)] && (
                <p className="text-sm text-amber-700">
                  Needs your approval again, because assistants can now do more. Reconnect it in{' '}
                  {connection.client_name}.
                </p>
              )}
            </div>
            <form method="post" action="/api/oauth/disconnect/">
              <input
                type="hidden"
                name="request"
                value={signForm('disconnect', uid, { id: connection.id })}
              />
              <button type="submit" className="text-red-600 hover:underline font-medium">
                Disconnect
              </button>
            </form>
          </li>
        ))}
      </ul>
      <p className="text-sm">
        An assistant that isn&apos;t used for {REFRESH_TOKEN_SECONDS / 86400} days is disconnected
        automatically.
      </p>
      {league && (
        <section className="border-t border-gray-200 pt-4 space-y-3">
          <h2 className="font-bold text-gray-800">Connect an assistant to {league.name}</h2>
          <p className="text-sm">
            The assistant can help you set up a new league, explain your settings, guide you to the right admin page and change
            your league&apos;s settings, venues, seasons, blind schedules and bonus triggers,
            award or remove players&apos; badges and merge duplicate players, each only after you confirm
            it in the chat. It can&apos;t see
            your players&apos; contact details or results.
          </p>
          <div className="text-sm">
            <p>Your league&apos;s connection address:</p>
            <code className="block mt-1 p-2 bg-gray-100 text-gray-800 rounded break-all select-all">
              {resourceUrl(league.slug, 'owner')}
            </code>
          </div>
          <ConnectSteps />
          <p className="text-sm">
            <a href={`/l/${league.slug}/admin/`} className="text-blue-600 hover:underline">
              Back to the league admin area
            </a>
          </p>
        </section>
      )}
      {played && (
        <section className="border-t border-gray-200 pt-4 space-y-3">
          <h2 className="font-bold text-gray-800">Ask about your own stats</h2>
          <p className="text-sm">
            {league
              ? 'A separate connection that only reads your own results. Add it the same way, with this address:'
              : `Connect an assistant that only reads your own results in ${played.name}. Your address:`}
          </p>
          <code className="block p-2 text-sm bg-gray-100 text-gray-800 rounded break-all select-all">
            {resourceUrl(played.slug, 'player')}
          </code>
          {!league && <ConnectSteps />}
          <p className="text-sm">
            <a href={`/l/${played.slug}/stats/`} className="text-blue-600 hover:underline">
              Back to Stats Plus
            </a>
          </p>
        </section>
      )}
    </AssistantCard>
  );
}
