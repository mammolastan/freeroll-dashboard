// app/api/[leagueSlug]/venues/route.ts
import { prisma } from "@/lib/prisma";
import { getLeagueIdBySlug } from "@/lib/league-utils";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getLeagueRole, canAccessAdmin } from "@/lib/league-auth";
import { createVenue } from "@/lib/services/venues";
import { ServiceError } from "@/lib/services/errors";

// GET /api/[leagueSlug]/venues
// GET /api/[leagueSlug]/venues?activeOnly=true
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ leagueSlug: string }> }
) {
  const { leagueSlug } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) {
    return NextResponse.json({ error: "League not found" }, { status: 404 });
  }

  const activeOnly = req.nextUrl.searchParams.get("activeOnly") === "true";

  // Use raw query to get venue stats efficiently
  type VenueRow = {
    id: number;
    name: string;
    address: string | null;
    notes: string | null;
    is_active: boolean;
    latitude: string | null;
    longitude: string | null;
    checkin_radius_meters: number;
    game_count: bigint;
    last_game_date: Date | null;
  };

  let sql = `
  SELECT
    v.id,
    v.name,
    v.address,
    v.notes,
    v.is_active,
    v.latitude,
    v.longitude,
    v.checkin_radius_meters,
    COUNT(g.id) as game_count,
    MAX(g.date) as last_game_date
  FROM venues v
  LEFT JOIN games g ON g.venue_id = v.id
  WHERE v.league_id = ${leagueId}
`;

  if (activeOnly) {
    sql += ` AND v.is_active = true`;
  }

  sql += `
  GROUP BY v.id
  ORDER BY 
    (MAX(g.date) IS NULL) ASC,
    MAX(g.date) DESC,
    v.name ASC
`;

  const venues = await prisma.$queryRawUnsafe<VenueRow[]>(sql);



  // Map to camelCase for frontend consistency
  const mappedVenues = venues.map((v) => ({
    id: v.id,
    name: v.name,
    address: v.address,
    notes: v.notes,
    isActive: v.is_active,
    latitude: v.latitude !== null ? Number(v.latitude) : null,
    longitude: v.longitude !== null ? Number(v.longitude) : null,
    checkinRadiusMeters: v.checkin_radius_meters,
    gameCount: Number(v.game_count),
    lastGameDate: v.last_game_date
      ? v.last_game_date.toISOString().split("T")[0]
      : null,
  }));

  return NextResponse.json({ venues: mappedVenues });
}

// POST /api/[leagueSlug]/venues
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ leagueSlug: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { leagueSlug } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) {
    return NextResponse.json({ error: "League not found" }, { status: 404 });
  }

  const role = await getLeagueRole(session.user.uid, leagueId);
  if (!canAccessAdmin(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json();

  try {
    const { venue } = await createVenue(leagueId, body, { playerUid: session.user.uid, source: "admin" });

    return NextResponse.json(
      {
        venue: {
          id: venue.id,
          name: venue.name,
          address: venue.address,
          notes: venue.notes,
          isActive: venue.is_active,
          latitude: venue.latitude !== null ? Number(venue.latitude) : null,
          longitude: venue.longitude !== null ? Number(venue.longitude) : null,
          checkinRadiusMeters: venue.checkin_radius_meters,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error creating venue:", error);
    return NextResponse.json(
      { error: "Failed to create venue" },
      { status: 500 }
    );
  }
}
