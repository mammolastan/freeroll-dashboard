/** Badges a league can award: enabled, and either site-wide (league 0) or its own. */
export const badgesForLeague = (leagueId: number) => ({
  OR: [{ league: 0 }, { league: leagueId }],
  enabled: true,
});
