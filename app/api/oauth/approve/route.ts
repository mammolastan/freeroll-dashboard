import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '@/lib/auth';
import { ApprovalForm, callbackUrl, isSameOrigin, verifyForm } from '@/lib/mcp/authorize';
import { getMcpClient } from '@/lib/mcp/clients';
import { getMcpLeague, isMcpEnabled, mayConnect } from '@/lib/mcp/config';
import { createConnection } from '@/lib/mcp/connections';
import { clientIp, isRateLimited, logMcp, notFound, plainText, readForm, tooManyRequests } from '@/lib/mcp/http';

export const dynamic = 'force-dynamic';

/** Receives the Allow or Cancel button from the consent page. */
export async function POST(request: Request) {
  if (!isMcpEnabled()) return notFound();
  if (isRateLimited(`approve:${clientIp(request.headers)}`, 20)) return tooManyRequests();

  const expired = () =>
    plainText('This page has expired. Go back to your assistant and connect again.', 403);

  if (!isSameOrigin(request)) return expired();
  const session = await getServerSession(authOptions);
  const uid = session?.user?.uid;
  if (!uid) return expired();

  const form = await readForm(request);
  const approval = verifyForm<ApprovalForm>('approve', uid, form?.request);
  if (!form || !approval) return expired();

  const back = (params: Record<string, string>) =>
    new NextResponse(null, {
      status: 303,
      headers: {
        Location: callbackUrl(approval.redirectUri, approval.state, params),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    });

  if (form.decision !== 'allow') {
    logMcp('connection declined', { client: approval.clientId });
    return back({ error: 'access_denied' });
  }

  // The page was checked when it was shown; check again now that it counts
  const [league, client] = await Promise.all([
    getMcpLeague({ id: approval.leagueId }),
    getMcpClient(approval.clientId),
  ]);
  if (!league || !client?.redirectUris.includes(approval.redirectUri)) return expired();
  if ((await mayConnect(approval.access, uid, league)) !== 'yes') return back({ error: 'access_denied' });

  const code = await createConnection({
    playerUid: uid,
    leagueId: league.id,
    access: approval.access,
    clientId: client.id,
    clientName: client.name,
    redirectUri: approval.redirectUri,
    codeChallenge: approval.codeChallenge,
  });
  logMcp('connection approved', { access: approval.access, client: client.id, league: league.slug });
  return back({ code });
}
