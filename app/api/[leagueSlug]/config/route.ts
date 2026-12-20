import { NextRequest, NextResponse } from 'next/server';
import { getLeagueIdBySlug } from '@/lib/league-utils';
import { getLeagueConfig } from '@/lib/league-config';

interface RouteParams {
  params: Promise<{ leagueSlug: string }>;
}

/**
 * Public endpoint to get league configuration settings.
 * Returns only public-facing settings (no authentication required).
 */
export async function GET(req: NextRequest, { params }: RouteParams) {
  const { leagueSlug } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);

  if (!leagueId) {
    return NextResponse.json({ error: 'League not found' }, { status: 404 });
  }

  const config = await getLeagueConfig(leagueId);

  // Display Badges off wins over the settings for single places that show badges
  const { badgesEnabled, homepageTiles, tvScreenSettings } = config;
  const { otherActiveGames, recentBadges } = tvScreenSettings.featuredModules;

  // Return only public-facing settings
  return NextResponse.json({
    leagueName: config.leagueName,
    leagueImageUrl: config.leagueImageUrl,
    timezone: config.timezone,
    badgesEnabled,
    bonusPointsEnabled: config.bonusPointsEnabled,
    smsEnabled: config.smsEnabled,
    resultEmails: config.resultEmails === true,
    homepageTiles: { ...homepageTiles, badges: badgesEnabled && homepageTiles.badges },
    tvScreenSettings: {
      slideRotationSeconds: tvScreenSettings.slideRotationSeconds,
      featuredModules: { otherActiveGames, recentBadges: badgesEnabled && recentBadges },
    },
  });
}
