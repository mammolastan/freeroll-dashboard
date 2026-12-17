// app/api/badges/all/route.ts

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getLeagueIdFromRequest } from "@/lib/league-utils";
import { getLeagueConfig } from "@/lib/league-config";
import { badgesForLeague } from "@/lib/league-badges";

/** The badges a league can award, for its public Badges page. Empty when Display Badges is off. */
export async function GET(request: Request) {
  try {
    const leagueId = await getLeagueIdFromRequest(request);
    const { badgesEnabled } = await getLeagueConfig(leagueId);
    if (!badgesEnabled) return NextResponse.json([]);

    const badges = await prisma.badge.findMany({
      where: badgesForLeague(leagueId),
      orderBy: {
        rarity: "desc",
      },
    });

    // Transform the data to match what the frontend expects
    const transformedBadges = badges.map((badge) => {
      return {
        badge_id: badge.badge_id,
        name: badge.short_description, // Use short_description as name
        short_description: badge.short_description,
        long_description: badge.long_description,
        icon: badge.icon || "default.svg",
        rarity: badge.rarity.toString(), // Convert number to string for consistency
        category: badge.category,
        tier: badge.tier,
        criteria: badge.criteria,
        quote: badge.quote,
        created_at: badge.created_at.toISOString(),
        updated_at: badge.updated_at.toISOString(),
        rarityNum: badge.rarity, // Keep numeric version for sorting
      };
    });

    return NextResponse.json(transformedBadges);
  } catch (error) {
    console.error("Error fetching all badges:", error);

    // More detailed error info
    if (error instanceof Error) {
      console.error("Error message:", error.message);
      console.error("Error stack:", error.stack);
    }

    return NextResponse.json(
      {
        error: "Failed to fetch badges",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
