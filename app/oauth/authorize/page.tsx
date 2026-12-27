import { getServerSession } from 'next-auth';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import { ApprovalForm, checkAuthorizationRequest, signForm } from '@/lib/mcp/authorize';
import { isMcpEnabled, mayConnect } from '@/lib/mcp/config';
import { clientIp, isRateLimited, logMcp } from '@/lib/mcp/http';
import { AssistantCard } from '../AssistantCard';
import { OwnerAccess } from './OwnerAccess';
import { PlayerAccess } from './PlayerAccess';
import { SwitchAccountButton } from './SwitchAccountButton';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Connect an assistant', robots: { index: false } };

/** Where Claude or ChatGPT sends a league owner, or a player, to approve access. */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isMcpEnabled()) notFound();
  if (isRateLimited(`authorize:${clientIp(await headers())}`, 30)) {
    return (
      <AssistantCard title="Too many attempts">
        <p>Please wait a minute and try again.</p>
      </AssistantCard>
    );
  }

  const params = await searchParams;
  const check = await checkAuthorizationRequest(params);
  if (!check.ok) {
    if ('redirectTo' in check) {
      logMcp('authorization refused', { reason: check.reason });
      redirect(check.redirectTo);
    }
    return (
      <AssistantCard title="Can't connect">
        <p>{check.message}</p>
      </AssistantCard>
    );
  }
  const { client, league, access, redirectUri, codeChallenge, state } = check.request;

  const thisPage = `/oauth/authorize/?${new URLSearchParams(params as Record<string, string>)}`;
  const loginPath = `/l/${league.slug}/login/?callbackUrl=${encodeURIComponent(thisPage)}`;

  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) redirect(loginPath);
  const { uid, name } = session.user;

  const allowed = await mayConnect(access, uid, league);
  if (allowed === 'not_yet') {
    return (
      <AssistantCard title="Not open yet">
        <p>
          Players of <strong>{league.name}</strong> can&apos;t connect an assistant to their stats
          yet.
        </p>
      </AssistantCard>
    );
  }
  if (allowed === 'no' && access === 'player') {
    return (
      <AssistantCard title="Player account needed">
        <p>
          You are signed in as <strong>{name}</strong>, which is not an account in{' '}
          <strong>{league.name}</strong>. Sign in with your account in that league to connect{' '}
          {client.name} to your stats.
        </p>
        <SwitchAccountButton loginPath={loginPath} />
      </AssistantCard>
    );
  }
  if (allowed === 'no') {
    logMcp('not the league owner', { league: league.slug });
    return (
      <AssistantCard title="Owner account needed">
        <p>
          You are signed in as <strong>{name}</strong>, which is not an owner of{' '}
          <strong>{league.name}</strong>. Only an owner of that league can connect {client.name}.
        </p>
        <SwitchAccountButton loginPath={loginPath} />
      </AssistantCard>
    );
  }

  const approval: ApprovalForm = {
    clientId: client.id,
    leagueId: league.id,
    access,
    redirectUri,
    codeChallenge,
    state,
  };

  return (
    <AssistantCard title={`Connect ${client.name} to ${access === 'owner' ? league.name : `your ${league.name} stats`}?`}>
      <p>
        You are signed in as <strong>{name}</strong>, {access === 'owner' ? 'an owner of' : 'a player in'}{' '}
        <strong>{league.name}</strong>.
      </p>
      {access === 'owner' ? <OwnerAccess assistant={client.name} /> : <PlayerAccess assistant={client.name} />}
      <p className="text-sm">
        This information is sent to the company that runs {client.name}. After you choose, you go
        back to <strong>{new URL(redirectUri).hostname}</strong>. You can disconnect at any time on
        the{' '}
        <a href="/oauth/connections/" className="text-blue-600 hover:underline">
          connected assistants
        </a>{' '}
        page.
      </p>
      <form method="post" action="/api/oauth/approve/" className="flex gap-3">
        <input type="hidden" name="request" value={signForm('approve', uid, approval)} />
        <button
          type="submit"
          name="decision"
          value="cancel"
          className="flex-1 py-2 px-4 border border-gray-300 hover:bg-gray-50 font-medium rounded-md transition-colors"
        >
          Cancel
        </button>
        <button
          type="submit"
          name="decision"
          value="allow"
          className="flex-1 py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-md transition-colors"
        >
          Allow
        </button>
      </form>
    </AssistantCard>
  );
}
