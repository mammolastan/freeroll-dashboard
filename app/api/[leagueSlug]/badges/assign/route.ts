// app/api/[leagueSlug]/badges/assign/route.ts

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getLeagueIdBySlug } from "@/lib/league-utils";
import { getLeagueRole } from "@/lib/league-auth";
import { awardBadge } from "@/lib/services/badges";
import { ServiceError } from "@/lib/services/errors";

interface RouteContext {
  params: Promise<{ leagueSlug: string }>;
}

// POST - Assign a badge to a player
export async function POST(req: NextRequest, { params }: RouteContext) {
  const { leagueSlug } = await params;
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) {
    return NextResponse.json({ error: "League not found" }, { status: 404 });
  }

  const userRole = await getLeagueRole(session.user.uid, leagueId);
  if (userRole !== "owner" && userRole !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const { badgeId, playerUid, description, earnedAt } = body;

    if (!badgeId || !playerUid) {
      return NextResponse.json(
        { error: "badgeId and playerUid are required" },
        { status: 400 }
      );
    }

    const { playerBadge } = await awardBadge(
      leagueId,
      { badgeId, playerUid, description, earnedAt },
      { playerUid: session.user.uid, source: "admin" }
    );

    return NextResponse.json(
      { success: true, playerBadge },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error assigning badge:", error);
    return NextResponse.json(
      { error: "Failed to assign badge" },
      { status: 500 }
    );
  }
}
