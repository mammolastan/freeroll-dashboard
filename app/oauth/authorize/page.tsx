import { getServerSession } from 'next-auth';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import { ApprovalForm, checkAuthorizationRequest, signForm } from '@/lib/mcp/authorize';
import { isLeagueOwner, isMcpEnabled } from '@/lib/mcp/config';
import { clientIp, isRateLimited, logMcp } from '@/lib/mcp/http';
import { AssistantCard } from '../AssistantCard';
import { SwitchAccountButton } from './SwitchAccountButton';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Connect an assistant', robots: { index: false } };

/** Where Claude or ChatGPT sends a league owner to approve access. */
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
  const { client, league, redirectUri, codeChallenge, state } = check.request;

  const thisPage = `/oauth/authorize/?${new URLSearchParams(params as Record<string, string>)}`;
  const loginPath = `/l/${league.slug}/login/?callbackUrl=${encodeURIComponent(thisPage)}`;

  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) redirect(loginPath);
  const { uid, name } = session.user;

  if (!(await isLeagueOwner(uid, league.id))) {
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
    redirectUri,
    codeChallenge,
    state,
  };

  return (
    <AssistantCard title={`Connect ${client.name} to ${league.name}?`}>
      <p>
        You are signed in as <strong>{name}</strong>, an owner of <strong>{league.name}</strong>.
      </p>
      <div>
        <p className="font-medium text-gray-800">{client.name} will be able to read:</p>
        <ul className="list-disc pl-5 mt-1">
          <li>the league&apos;s name</li>
          <li>
            its settings: time zone, scoring, game defaults, text messages on or off, weekly cleanup
            email, homepage, TV screen, phone app and branding
          </li>
          <li>its venues (names only, no addresses or notes) and seasons</li>
          <li>its blind schedules, bonus triggers and the badges it can award</li>
          <li>its players&apos; names, nicknames and profile photos, and the badges they have</li>
          <li>
            for players who may be the same person: how many games each played and when, and whether
            they have a login (never the login itself)
          </li>
          <li>
            a cleanup report on its games and unfinished tournaments: their dates, venues and titles,
            and problems such as a missing season or two players on the same place (never who)
          </li>
        </ul>
      </div>
      <div>
        <p className="font-medium text-gray-800">{client.name} will be able to change:</p>
        <ul className="list-disc pl-5 mt-1">
          <li>
            the league&apos;s settings listed above; the scoring only until your first game is
            finalized
          </li>
          <li>which steps of the first setup of your league you have finished or skipped</li>
          <li>
            its venues (including the address you give it), seasons, blind schedules and bonus
            triggers, and create its next seasons
          </li>
          <li>
            which season past games count in: it can add games you choose to a season they are
            missing, which changes that season&apos;s rankings, and take out again the ones it added
          </li>
          <li>
            its players&apos; badges: it can award a badge to a player and remove one, after you
            confirm each one
          </li>
          <li>
            duplicate players: it can merge two players who are the same person into one, after you
            confirm that exact pair, and undo it for 30 days
          </li>
          <li>
            each only after you confirm the change in the chat. It shows you what will change first,
            and nothing changes until you say yes.
          </li>
          <li>
            not the pictures, nor the scoring after your first game, and it can&apos;t delete
            anything else, make a venue or season inactive, or move games from one season to
            another: for those it gives you the steps to follow in the admin pages
          </li>
        </ul>
        <p className="mt-1">
          Every change is recorded with your name, the time and the values before and after, and{' '}
          {client.name} can show you that list.
        </p>
      </div>
      <div>
        <p className="font-medium text-gray-800">It will not be able to:</p>
        <ul className="list-disc pl-5 mt-1">
          <li>
            change players&apos; names, accounts or anything else about them, except by merging a
            duplicate
          </li>
          <li>see players&apos; email addresses, phone numbers or other contact details</li>
          <li>see players&apos; points or rankings</li>
          <li>see or change any other league</li>
        </ul>
      </div>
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
