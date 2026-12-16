import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSameOrigin, verifyForm } from '@/lib/mcp/authorize';
import { isMcpEnabled, issuer } from '@/lib/mcp/config';
import { revokeConnection } from '@/lib/mcp/connections';
import { notFound, plainText, readForm } from '@/lib/mcp/http';

export const dynamic = 'force-dynamic';

/** Receives the Disconnect button from the connected assistants page. */
export async function POST(request: Request) {
  if (!isMcpEnabled()) return notFound();

  const session = await getServerSession(authOptions);
  const uid = session?.user?.uid;
  const form = isSameOrigin(request) && uid ? await readForm(request) : null;
  const signed = uid ? verifyForm<{ id: string }>('disconnect', uid, form?.request) : null;
  const connection =
    uid && signed
      ? await prisma.mcpConnection.findFirst({
          where: { id: signed.id, player_uid: uid },
          select: { id: true },
        })
      : null;
  if (!connection) return plainText('This page has expired. Go back, reload it and try again.', 403);

  await revokeConnection(connection.id, 'disconnected by owner');
  return new NextResponse(null, {
    status: 303,
    headers: { Location: `${issuer()}/oauth/connections/`, 'Cache-Control': 'no-store' },
  });
}
