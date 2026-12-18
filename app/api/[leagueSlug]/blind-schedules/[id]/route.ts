// app/api/[leagueSlug]/blind-schedules/[id]/route.ts

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getLeagueIdBySlug } from "@/lib/league-utils";
import { getLeagueRole, canAccessAdmin } from "@/lib/league-auth";
import { deleteBlindSchedule, updateBlindSchedule } from "@/lib/services/blind-schedules";
import { ServiceError } from "@/lib/services/errors";

interface RouteContext {
  params: Promise<{ leagueSlug: string; id: string }>;
}

// PATCH — update name, description, and/or levels (admin/owner only)
// System schedules (league_id IS NULL) cannot be edited via this route.
export async function PATCH(req: NextRequest, { params }: RouteContext) {
  try {
    const { leagueSlug, id } = await params;
    const scheduleId = parseInt(id, 10);
    if (isNaN(scheduleId)) {
      return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }

    const session = await getServerSession(authOptions);
    if (!session?.user?.uid) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const leagueId = await getLeagueIdBySlug(leagueSlug);
    if (!leagueId) {
      return NextResponse.json({ error: "League not found" }, { status: 404 });
    }

    const role = await getLeagueRole(session.user.uid, leagueId);
    if (!canAccessAdmin(role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Only the league's own schedules: system schedules cannot be edited
    const body = await req.json();
    await updateBlindSchedule(leagueId, scheduleId, body, { playerUid: session.user.uid, source: "admin" });

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[blind-schedules PATCH]", error);
    return NextResponse.json({ error: "Failed to update schedule" }, { status: 500 });
  }
}

// DELETE — soft delete (admin/owner only, league schedules only)
export async function DELETE(req: NextRequest, { params }: RouteContext) {
  try {
    const { leagueSlug, id } = await params;
    const scheduleId = parseInt(id, 10);
    if (isNaN(scheduleId)) {
      return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }

    const session = await getServerSession(authOptions);
    if (!session?.user?.uid) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const leagueId = await getLeagueIdBySlug(leagueSlug);
    if (!leagueId) {
      return NextResponse.json({ error: "League not found" }, { status: 404 });
    }

    const role = await getLeagueRole(session.user.uid, leagueId);
    if (!canAccessAdmin(role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Soft delete, league schedules only: system schedules cannot be deleted
    await deleteBlindSchedule(leagueId, scheduleId, { playerUid: session.user.uid, source: "admin" });

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[blind-schedules DELETE]", error);
    return NextResponse.json({ error: "Failed to delete schedule" }, { status: 500 });
  }
}
