// app/api/[leagueSlug]/admin/bonus-triggers/route.ts

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getLeagueIdBySlug } from "@/lib/league-utils";
import { getLeagueRole, canAccessAdmin } from "@/lib/league-auth";
import { SYSTEM_DEFAULT_TRIGGERS } from "@/lib/default-triggers";

// System defaults use league_id = null
const SYSTEM_DEFAULT_LEAGUE_ID = null;

interface RouteParams {
  params: Promise<{ leagueSlug: string }>;
}

// Ensure system defaults exist in the database
async function ensureSystemDefaults() {
  for (const defaultTrigger of SYSTEM_DEFAULT_TRIGGERS) {
    const existing = await prisma.bonus_trigger_types.findFirst({
      where: {
        league_id: SYSTEM_DEFAULT_LEAGUE_ID,
        name: defaultTrigger.name,
      },
    });

    if (!existing) {
      await prisma.bonus_trigger_types.create({
        data: {
          league_id: SYSTEM_DEFAULT_LEAGUE_ID,
          name: defaultTrigger.name,
          points: defaultTrigger.points,
          description: defaultTrigger.description,
          icon: defaultTrigger.icon,
          is_active: true,
        },
      });
    }
  }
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
      ...(includeInactive ? {} : { is_active: true }),
    },
    orderBy: { name: "asc" },
  });

  // Separate league triggers and system defaults
  const leagueTriggers = triggers.filter((t) => t.league_id === leagueId);
  const systemDefaults = triggers.filter((t) => t.league_id === SYSTEM_DEFAULT_LEAGUE_ID);

  // Build merged list: league triggers take precedence over system defaults (by name)
  const leagueTriggerNames = new Set(leagueTriggers.map((t) => t.name.toLowerCase()));

  const mergedTriggers = [
    // League-specific triggers (including overrides of defaults)
    ...leagueTriggers.map((trigger) => {
      // Check if this is an override of a system default
      const isOverride = systemDefaults.some(
        (d) => d.name.toLowerCase() === trigger.name.toLowerCase()
      );
      return {
        id: trigger.id,
        name: trigger.name,
        points: trigger.points,
        description: trigger.description,
        icon: trigger.icon,
        isActive: trigger.is_active,
        isSystemDefault: isOverride, // It's based on a system default
        isOverride: isOverride, // This league has customized it
        createdAt: trigger.created_at.toISOString(),
        updatedAt: trigger.updated_at.toISOString(),
      };
    }),
    // System defaults that haven't been overridden
    ...systemDefaults
      .filter((d) => !leagueTriggerNames.has(d.name.toLowerCase()))
      .map((trigger) => ({
        id: trigger.id,
        name: trigger.name,
        points: trigger.points,
        description: trigger.description,
        icon: trigger.icon,
        isActive: trigger.is_active,
        isSystemDefault: true, // This is a system default
        isOverride: false, // Not customized by this league
        createdAt: trigger.created_at.toISOString(),
        updatedAt: trigger.updated_at.toISOString(),
      })),
  ].sort((a, b) => a.name.localeCompare(b.name));

  return NextResponse.json({ triggers: mergedTriggers });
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
  const { name, points, description, icon, isActive } = body;

  // Validate required fields
  if (!name?.trim()) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 });
  }

  if (typeof points !== "number" || points < 0) {
    return NextResponse.json(
      { error: "Points must be a non-negative number" },
      { status: 400 }
    );
  }

  try {
    const trigger = await prisma.bonus_trigger_types.create({
      data: {
        league_id: leagueId,
        name: name.trim(),
        points,
        description: description?.trim() || null,
        icon: icon?.trim() || null,
        is_active: isActive !== undefined ? Boolean(isActive) : true,
      },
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
    // Check for unique constraint violation
    if (
      error instanceof Error &&
      error.message.includes("Unique constraint failed")
    ) {
      return NextResponse.json(
        { error: "A trigger with this name already exists" },
        { status: 409 }
      );
    }
    console.error("Error creating bonus trigger:", error);
    return NextResponse.json(
      { error: "Failed to create bonus trigger" },
      { status: 500 }
    );
  }
}
