import { getServerSession } from 'next-auth';
import { notFound } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { signForm } from '@/lib/mcp/authorize';
import { isMcpEnabled, REFRESH_TOKEN_SECONDS } from '@/lib/mcp/config';
import { AssistantCard } from '../AssistantCard';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Connected assistants', robots: { index: false } };

const formatDate = (date: Date) => date.toLocaleDateString('en-US', { dateStyle: 'medium' });

/** Where an owner sees, and ends, the connections they approved. */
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
    select: { id: true, client_name: true, created_at: true, last_used_at: true },
  });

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
                Connected {formatDate(connection.created_at)}
                {connection.last_used_at && `, last used ${formatDate(connection.last_used_at)}`}
              </p>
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
    </AssistantCard>
  );
}
