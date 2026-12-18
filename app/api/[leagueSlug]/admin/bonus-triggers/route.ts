// app/api/[leagueSlug]/admin/bonus-triggers/route.ts

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getLeagueIdBySlug } from "@/lib/league-utils";
import { getLeagueRole, canAccessAdmin } from "@/lib/league-auth";
import { mergeBonusTriggers } from "@/lib/bonus-triggers";
import { createBonusTrigger, ensureSystemDefaults } from "@/lib/services/bonus-triggers";
import { ServiceError } from "@/lib/services/errors";

// System defaults use league_id = null
const SYSTEM_DEFAULT_LEAGUE_ID = null;

interface RouteParams {
  params: Promise<{ leagueSlug: string }>;
}

// GET /api/[leagueSlug]/admin/bonus-triggers - List all trigger types for the league
export async function GET(req: NextRequest, { params }: RouteParams) {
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

  // Ensure system defaults exist
  await ensureSystemDefaults();

  // Check if includeInactive query param is present
  const includeInactive =
    req.nextUrl.searchParams.get("includeInactive") === "true";

  // Fetch both league-specific triggers AND system defaults (league_id = null)
  const triggers = await prisma.bonus_trigger_types.findMany({
    where: {
      OR: [
        { league_id: leagueId },
        { league_id: SYSTEM_DEFAULT_LEAGUE_ID },
      ],
    },
    orderBy: { name: "asc" },
  });

  const mergedTriggers = mergeBonusTriggers(triggers, leagueId).map(
    ({ trigger, isSystemDefault, isOverride }) => ({
      id: trigger.id,
      name: trigger.name,
      points: trigger.points,
      description: trigger.description,
      icon: trigger.icon,
      isActive: trigger.is_active,
      isSystemDefault,
      isOverride,
      createdAt: trigger.created_at.toISOString(),
      updatedAt: trigger.updated_at.toISOString(),
    })
  );

  // Only after merging: a league's deactivated copy must still hide the system one
  return NextResponse.json({
    triggers: includeInactive
      ? mergedTriggers
      : mergedTriggers.filter((trigger) => trigger.isActive),
  });
}

// POST /api/[leagueSlug]/admin/bonus-triggers - Create a new trigger type
export async function POST(req: NextRequest, { params }: RouteParams) {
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
    const { trigger } = await createBonusTrigger(leagueId, body, {
      playerUid: session.user.uid,
      source: "admin",
    });

    return NextResponse.json(
      {
        trigger: {
          id: trigger.id,
          name: trigger.name,
          points: trigger.points,
          description: trigger.description,
          icon: trigger.icon,
          isActive: trigger.is_active,
          createdAt: trigger.created_at.toISOString(),
          updatedAt: trigger.updated_at.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error creating bonus trigger:", error);
    return NextResponse.json(
      { error: "Failed to create bonus trigger" },
      { status: 500 }
    );
  }
}
