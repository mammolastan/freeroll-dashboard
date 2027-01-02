/** What a league owner approves. Change APPROVED_ACCESS in lib/mcp/config.ts when the tools share more than this. */
export function OwnerAccess({ assistant }: { assistant: string }) {
  return (
    <>
      <div>
        <p className="font-medium text-gray-800">{assistant} will be able to read:</p>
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
            its finished games: when and where, who played, the place each player finished in and
            their bonus points
          </li>
          <li>
            a cleanup report on its games and unfinished tournaments: their dates, venues and titles,
            and problems such as a missing season or two players on the same place (never who)
          </li>
        </ul>
      </div>
      <div>
        <p className="font-medium text-gray-800">{assistant} will be able to change:</p>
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
            bonus points in finished games: it can give them to everyone who played or to the
            players you choose, and take them back, which changes totals and rankings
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
          {assistant} can show you that list.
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
          <li>see players&apos; total points or rankings</li>
          <li>see or change any other league</li>
        </ul>
      </div>
    </>
  );
}
