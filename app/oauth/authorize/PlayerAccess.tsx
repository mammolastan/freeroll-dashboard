/** What a player approves. Change APPROVED_ACCESS in lib/mcp/config.ts when the tools share more than this. */
export function PlayerAccess({ assistant }: { assistant: string }) {
  return (
    <>
      <div>
        <p className="font-medium text-gray-800">{assistant} will be able to read:</p>
        <ul className="list-disc pl-5 mt-1">
          <li>your name, nickname, favorite hand and favorite pro</li>
          <li>
            every finalized game you played: date, venue, director, placement, points, bonuses and
            knockouts
          </li>
          <li>your place in each season, your badges, and reviews other players wrote about you</li>
          <li>the ratings and comments you gave after a game</li>
          <li>
            the names, nicknames and results of players who were in the same games, which the
            league&apos;s game pages also show
          </li>
        </ul>
      </div>
      <div>
        <p className="font-medium text-gray-800">It will not be able to:</p>
        <ul className="list-disc pl-5 mt-1">
          <li>change anything</li>
          <li>see anyone&apos;s email address, phone number or birthday, including yours</li>
          <li>look up another player&apos;s record, or run the league, even if you are an owner</li>
        </ul>
      </div>
    </>
  );
}
