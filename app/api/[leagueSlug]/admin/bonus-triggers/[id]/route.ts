// app/api/[leagueSlug]/admin/bonus-triggers/[id]/route.ts

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getLeagueIdBySlug } from "@/lib/league-utils";
import { getLeagueRole, canAccessAdmin } from "@/lib/league-auth";
import { deleteBonusTrigger, findLeagueTrigger, updateBonusTrigger } from "@/lib/services/bonus-triggers";
import { ServiceError } from "@/lib/services/errors";

// System defaults use league_id = null
const SYSTEM_DEFAULT_LEAGUE_ID = null;

interface RouteParams {
  params: Promise<{ leagueSlug: string; id: string }>;
}

// GET /api/[leagueSlug]/admin/bonus-triggers/[id] - Get a single trigger type
export async function GET(req: NextRequest, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { leagueSlug, id } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) {
    return NextResponse.json({ error: "League not found" }, { status: 404 });
  }

  const role = await getLeagueRole(session.user.uid, leagueId);
  if (!canAccessAdmin(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const triggerId = parseInt(id);
  if (isNaN(triggerId)) {
    return NextResponse.json({ error: "Invalid trigger ID" }, { status: 400 });
  }

  // Allow fetching both league-specific and system default triggers
  const trigger = await prisma.bonus_trigger_types.findFirst({
    where: {
      id: triggerId,
      OR: [{ league_id: leagueId }, { league_id: SYSTEM_DEFAULT_LEAGUE_ID }],
    },
  });

  if (!trigger) {
    return NextResponse.json(
      { error: "Trigger type not found" },
      { status: 404 }
    );
  }

  const isSystemDefault = trigger.league_id === SYSTEM_DEFAULT_LEAGUE_ID;

  return NextResponse.json({
    trigger: {
      id: trigger.id,
      name: trigger.name,
      points: trigger.points,
      description: trigger.description,
      icon: trigger.icon,
      isActive: trigger.is_active,
      isSystemDefault,
      isOverride: false, // This endpoint returns the actual record, not merged
      createdAt: trigger.created_at.toISOString(),
      updatedAt: trigger.updated_at.toISOString(),
    },
  });
}

// PUT /api/[leagueSlug]/admin/bonus-triggers/[id] - Update a trigger type
// If editing a system default (league_id=0), creates a league-specific override
export async function PUT(req: NextRequest, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { leagueSlug, id } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) {
    return NextResponse.json({ error: "League not found" }, { status: 404 });
  }

  const role = await getLeagueRole(session.user.uid, leagueId);
  if (!canAccessAdmin(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const triggerId = parseInt(id);
  if (isNaN(triggerId)) {
    return NextResponse.json({ error: "Invalid trigger ID" }, { status: 400 });
  }

  // Find the trigger - could be league-specific or system default
  if (!(await findLeagueTrigger(leagueId, triggerId))) {
    return NextResponse.json(
      { error: "Trigger type not found" },
      { status: 404 }
    );
  }

  const body = await req.json();

  try {
    // Editing a system default creates (or updates) the league's own copy of it
    const { trigger, isSystemDefault } = await updateBonusTrigger(leagueId, triggerId, body, {
      playerUid: session.user.uid,
      source: "admin",
    });

    return NextResponse.json({
      trigger: {
        id: trigger.id,
        name: trigger.name,
        points: trigger.points,
        description: trigger.description,
        icon: trigger.icon,
        isActive: trigger.is_active,
        isSystemDefault: isSystemDefault,
        isOverride: isSystemDefault, // If we just created/updated an override
        createdAt: trigger.created_at.toISOString(),
        updatedAt: trigger.updated_at.toISOString(),
      },
    });
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error updating bonus trigger:", error);
    return NextResponse.json(
      { error: "Failed to update bonus trigger" },
      { status: 500 }
    );
  }
}

// DELETE /api/[leagueSlug]/admin/bonus-triggers/[id] - Delete or reset a trigger type
// - System defaults (league_id=0): Cannot be deleted
// - League overrides of defaults: Deletes the override, reverting to system default
// - Custom league triggers: Soft delete (deactivate)
export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { leagueSlug, id } = await params;
  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) {
    return NextResponse.json({ error: "League not found" }, { status: 404 });
  }

  const role = await getLeagueRole(session.user.uid, leagueId);
  if (!canAccessAdmin(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const triggerId = parseInt(id);
  if (isNaN(triggerId)) {
    return NextResponse.json({ error: "Invalid trigger ID" }, { status: 400 });
  }

  try {
    // System defaults cannot be deleted; a league's override is removed, so the
    // system default is back; a custom league trigger is deactivated
    const { revertedToDefault } = await deleteBonusTrigger(leagueId, triggerId, {
      playerUid: session.user.uid,
      source: "admin",
    });

    if (revertedToDefault) {
      return NextResponse.json({
        success: true,
        revertedToDefault: true,
        message: "Override removed. Trigger reverted to system default.",
      });
    }
    return NextResponse.json({
      success: true,
      revertedToDefault: false,
    });
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error deleting bonus trigger:", error);
    return NextResponse.json(
      { error: "Failed to delete bonus trigger" },
      { status: 500 }
    );
  }
}
