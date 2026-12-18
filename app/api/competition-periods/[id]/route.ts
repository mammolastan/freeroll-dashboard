// app/api/competition-periods/[id]/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getLeagueRole, canAccessAdmin } from "@/lib/league-auth";
import { deleteSeason, seasonLeague, updateSeason } from "@/lib/services/seasons";
import { ServiceError } from "@/lib/services/errors";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// PATCH - Update a competition period
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const periodId = parseInt(id);

    if (isNaN(periodId)) {
      return NextResponse.json(
        { error: "Invalid period ID" },
        { status: 400 }
      );
    }

    // Fetch period to verify it exists and get league_id for auth check
    const leagueId = await seasonLeague(periodId);
    if (leagueId === null) {
      return NextResponse.json(
        { error: "Competition period not found" },
        { status: 404 }
      );
    }

    const role = await getLeagueRole(session.user.uid, leagueId);
    if (!canAccessAdmin(role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();
    const { name, period_type, start_date, end_date, is_active } = body;

    const { season } = await updateSeason(
      leagueId,
      periodId,
      { name, period_type, start_date, end_date, is_active },
      { playerUid: session.user.uid, source: "admin" }
    );

    return NextResponse.json(season);
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error updating competition period:", error);
    return NextResponse.json(
      { error: "Failed to update competition period" },
      { status: 500 }
    );
  }
}

// DELETE - Delete a competition period
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const periodId = parseInt(id);

    if (isNaN(periodId)) {
      return NextResponse.json(
        { error: "Invalid period ID" },
        { status: 400 }
      );
    }

    // Fetch period to verify it exists and get league_id for auth check
    const leagueId = await seasonLeague(periodId);
    if (leagueId === null) {
      return NextResponse.json(
        { error: "Competition period not found" },
        { status: 404 }
      );
    }

    const role = await getLeagueRole(session.user.uid, leagueId);
    if (!canAccessAdmin(role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    await deleteSeason(leagueId, periodId, { playerUid: session.user.uid, source: "admin" });

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error deleting competition period:", error);
    return NextResponse.json(
      { error: "Failed to delete competition period" },
      { status: 500 }
    );
  }
}
