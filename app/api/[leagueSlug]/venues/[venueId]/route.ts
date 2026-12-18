// app/api/[leagueSlug]/venues/[venueId]/route.ts
import { getLeagueIdBySlug } from "@/lib/league-utils";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getLeagueRole, canAccessAdmin } from "@/lib/league-auth";
import { deleteVenue, findLeagueVenue, updateVenue } from "@/lib/services/venues";
import { ServiceError } from "@/lib/services/errors";

// PUT /api/[leagueSlug]/venues/[venueId]
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ leagueSlug: string; venueId: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { leagueSlug, venueId } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) {
    return NextResponse.json({ error: "League not found" }, { status: 404 });
  }

  const role = await getLeagueRole(session.user.uid, leagueId);
  if (!canAccessAdmin(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const id = parseInt(venueId);
  if (isNaN(id)) {
    return NextResponse.json({ error: "Invalid venue ID" }, { status: 400 });
  }

  // Verify venue belongs to this league
  if (!(await findLeagueVenue(leagueId, id))) {
    return NextResponse.json({ error: "Venue not found" }, { status: 404 });
  }

  const body = await req.json();

  try {
    const { venue } = await updateVenue(leagueId, id, body, {
      playerUid: session.user.uid,
      source: "admin",
    });

    return NextResponse.json({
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
    });
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error updating venue:", error);
    return NextResponse.json(
      { error: "Failed to update venue" },
      { status: 500 }
    );
  }
}

// DELETE /api/[leagueSlug]/venues/[venueId]
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ leagueSlug: string; venueId: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { leagueSlug, venueId } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) {
    return NextResponse.json({ error: "League not found" }, { status: 404 });
  }

  const role = await getLeagueRole(session.user.uid, leagueId);
  if (!canAccessAdmin(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const id = parseInt(venueId);
  if (isNaN(id)) {
    return NextResponse.json({ error: "Invalid venue ID" }, { status: 400 });
  }

  try {
    // Refused while any game or tournament draft uses the venue
    await deleteVenue(leagueId, id, { playerUid: session.user.uid, source: "admin" });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error deleting venue:", error);
    return NextResponse.json(
      { error: "Failed to delete venue" },
      { status: 500 }
    );
  }
}
