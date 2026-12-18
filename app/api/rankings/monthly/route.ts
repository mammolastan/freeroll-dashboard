// app/api/rankings/monthly/route.ts
import { NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getLeagueIdFromRequest } from "@/lib/league-utils";
import { getRankingsCacheTags } from "@/lib/rankings-cache";

interface VenueRanking {
  venue: string;
  rank: number;
  points: number;
}

interface PlayerRanking {
  name: string;
  uid: string;
  nickname?: string | null;
  qualifyingVenues: VenueRanking[];
  bubbleVenues: VenueRanking[];
  isQualified: boolean;
  isBubble: boolean;
}

function checkIfQualified(qualifyingVenues: VenueRanking[]): boolean {
  return qualifyingVenues.some((venue) => venue.rank <= 4);
}

// Core ranking calculation logic - filters by games tagged to the period
async function calculateMonthlyRankings(
  leagueId: number,
  periodId: number,
  periodName: string,
  startDate: Date,
  endDate: Date
) {
  // Get all venues for games tagged to this period
  const venues = await prisma.$queryRaw<{ name: string }[]>`
    SELECT DISTINCT v.name
    FROM venues v
    JOIN games g ON g.venue_id = v.id
    JOIN game_periods gp ON gp.game_id = g.id
    WHERE gp.period_id = ${periodId}
    AND g.league_id = ${leagueId}
    AND v.name != 'bonus'
  `;

  // Get overall rankings (top 200) - only games tagged to this period
  const overallRankings = await prisma.$queryRaw<
    {
      name: string;
      uid: string;
      totalPoints: bigint;
      rank: bigint;
      nickname: string | null;
    }[]
  >`
    SELECT
      p.name,
      p.uid,
      p.nickname,
      p.totalPoints,
      @rank := @rank + 1 as rank
    FROM (
      SELECT
        CONCAT(COALESCE(pl.first_name, ''), ' ', COALESCE(pl.last_name, '')) as name,
        pl.uid,
        pl.nickname,
        SUM(a.points + COALESCE(g.bonus_points, 0)) +
        COALESCE((
          SELECT SUM(gta.total_points)
          FROM game_trigger_awards gta
          JOIN games gtag ON gtag.id = gta.game_id
          JOIN game_periods gtagp ON gtagp.game_id = gtag.id
          WHERE gta.player_uid = pl.uid
          AND gtag.league_id = ${leagueId}
          AND gtagp.period_id = ${periodId}
        ), 0) as totalPoints,
        AVG(a.player_score) as avgScore
      FROM appearances a
      JOIN games g ON g.id = a.game_id
      JOIN game_periods gp ON gp.game_id = g.id
      JOIN venues v ON v.id = g.venue_id
      JOIN players_v2 pl ON pl.id = a.player_id
      WHERE gp.period_id = ${periodId}
      AND g.league_id = ${leagueId}
      AND g.date IS NOT NULL
      AND a.placement IS NOT NULL
      AND v.name != 'bonus'
      GROUP BY pl.id, pl.uid, pl.first_name, pl.last_name, pl.nickname
      ORDER BY totalPoints DESC, avgScore DESC
    ) p,
    (SELECT @rank := 0) r
    LIMIT 200
  `;

  // For each venue, get player rankings
  const venueRankings = await Promise.all(
    venues.map(async (venue) => {
      const rankings = await prisma.$queryRaw<
        {
          name: string;
          uid: string;
          totalPoints: bigint;
          rank: bigint;
        }[]
      >`
        SELECT
          name,
          uid,
          totalPoints,
          @vrank := @vrank + 1 as rank
        FROM (
          SELECT
            CONCAT(COALESCE(pl.first_name, ''), ' ', COALESCE(pl.last_name, '')) as name,
            pl.uid,
            SUM(a.points + COALESCE(g.bonus_points, 0)) +
            COALESCE((
              SELECT SUM(gta.total_points)
              FROM game_trigger_awards gta
              JOIN games gtag ON gtag.id = gta.game_id
              JOIN game_periods gtagp ON gtagp.game_id = gtag.id
              JOIN venues gtav ON gtav.id = gtag.venue_id
              WHERE gta.player_uid = pl.uid
              AND gtag.league_id = ${leagueId}
              AND gtav.name = ${venue.name}
              AND gtagp.period_id = ${periodId}
            ), 0) as totalPoints,
            AVG(a.player_score) as avgScore
          FROM appearances a
          JOIN games g ON g.id = a.game_id
          JOIN game_periods gp ON gp.game_id = g.id
          JOIN venues v ON v.id = g.venue_id
          JOIN players_v2 pl ON pl.id = a.player_id
          WHERE gp.period_id = ${periodId}
          AND g.league_id = ${leagueId}
          AND v.name = ${venue.name}
          GROUP BY pl.id, pl.uid, pl.first_name, pl.last_name
          ORDER BY totalPoints DESC, avgScore DESC
        ) ranked_venue_players,
        (SELECT @vrank := 0) r
        LIMIT 4
      `;

      return {
        venue: venue.name,
        rankings: rankings.map((r) => ({
          ...r,
          rank: Number(r.rank),
          totalPoints: Number(r.totalPoints),
        })),
      };
    })
  );

  // Combine data to create final rankings
  const rankings: PlayerRanking[] = overallRankings.map((player) => {
    const qualifyingVenues: VenueRanking[] = [];
    const bubbleVenues: VenueRanking[] = [];

    // Check each venue for qualification status
    venueRankings.forEach((venue) => {
      const playerAtVenue = venue.rankings.find((r) => r.uid === player.uid);
      if (playerAtVenue && playerAtVenue.rank <= 4) {
        qualifyingVenues.push({
          venue: venue.venue,
          rank: playerAtVenue.rank,
          points: Number(playerAtVenue.totalPoints),
        });
      }
    });

    return {
      name: player.name,
      nickname: player.nickname,
      uid: player.uid,
      qualifyingVenues,
      bubbleVenues,
      isQualified: checkIfQualified(qualifyingVenues),
      isBubble: false, // No longer using bubble classification
    };
  });

  return {
    rankings,
    month: periodName,
    year: startDate.getFullYear(),
    period_id: periodId,
    period_name: periodName,
    dateRange: {
      start: startDate.toISOString(),
      end: endDate.toISOString(),
    },
  };
}

// Cached function for period-based monthly rankings
async function fetchCachedMonthlyRankings(
  leagueId: number,
  periodId: number
) {
  const period = await prisma.competition_periods.findUnique({
    where: { id: periodId },
  });

  if (!period) {
    return { error: "Period not found" };
  }

  return calculateMonthlyRankings(
    leagueId,
    periodId,
    period.name,
    period.start_date,
    period.end_date
  );
}

// Create cached version with dynamic tags
function getCachedMonthlyRankings(leagueId: number, periodId: number) {
  const tags = getRankingsCacheTags(leagueId, "monthly");

  return unstable_cache(
    () => fetchCachedMonthlyRankings(leagueId, periodId),
    [`monthly-rankings-${leagueId}-${periodId}`],
    { tags }
  )();
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const leagueId = await getLeagueIdFromRequest(request);

    const periodIdParam = searchParams.get("period_id");

    if (!periodIdParam) {
      return NextResponse.json(
        { error: "period_id parameter is required" },
        { status: 400 }
      );
    }

    const periodId = parseInt(periodIdParam);
    if (isNaN(periodId)) {
      return NextResponse.json(
        { error: "Invalid period_id parameter" },
        { status: 400 }
      );
    }

    const result = await getCachedMonthlyRankings(leagueId, periodId);

    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: 404 }
      );
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("Monthly rankings error:", error);
    return NextResponse.json(
      { error: "Failed to fetch monthly rankings" },
      { status: 500 }
    );
  }
}
