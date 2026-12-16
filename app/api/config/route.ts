import { NextRequest, NextResponse } from 'next/server';
import { getLeagueIdFromRequest } from '@/lib/league-utils';
import { getLeagueConfig } from '@/lib/league-config';

/**
 * Legacy/query-param entry for public league config.
 * Prefer `/api/[leagueSlug]/config` when the slug is known; this route resolves
 * league via `getLeagueIdFromRequest` (?league=, ?league_id=, session, defaults).
 */
export async function GET(req: NextRequest) {
  const leagueId = await getLeagueIdFromRequest(req);
  const config = await getLeagueConfig(leagueId);

  return NextResponse.json({
    leagueName: config.leagueName,
    leagueImageUrl: config.leagueImageUrl,
    timezone: config.timezone,
    badgesEnabled: config.badgesEnabled,
    bonusPointsEnabled: config.bonusPointsEnabled,
    // Listed one by one so retired keys still in saved settings are not returned
    gameDefaults: {
      allowChat: config.gameDefaults.allowChat,
      allowSelfCheckIn: config.gameDefaults.allowSelfCheckIn,
      defaultBlindScheduleId: config.gameDefaults.defaultBlindScheduleId,
      defaultStartPoints: config.gameDefaults.defaultStartPoints,
      defaultTDMessage: config.gameDefaults.defaultTDMessage,
    },
  });
}
