// app/api/[leagueSlug]/admin/bonus-triggers/[id]/route.ts

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getLeagueIdBySlug } from "@/lib/league-utils";
import { getLeagueRole, canAccessAdmin } from "@/lib/league-auth";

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
  const existing = await prisma.bonus_trigger_types.findFirst({
    where: {
      id: triggerId,
      OR: [{ league_id: leagueId }, { league_id: SYSTEM_DEFAULT_LEAGUE_ID }],
    },
  });

  if (!existing) {
    return NextResponse.json(
      { error: "Trigger type not found" },
      { status: 404 }
    );
  }

  const body = await req.json();
  const { name, points, description, icon, isActive } = body;

  // Validate points if provided
  if (points !== undefined && (typeof points !== "number" || points < 0)) {
    return NextResponse.json(
      { error: "Points must be a non-negative number" },
      { status: 400 }
    );
  }

  const isSystemDefault = existing.league_id === SYSTEM_DEFAULT_LEAGUE_ID;

  try {
    let trigger;

    if (isSystemDefault) {
      // Creating an override of a system default
      // Check if an override already exists
      const existingOverride = await prisma.bonus_trigger_types.findFirst({
        where: {
          league_id: leagueId,
          name: existing.name,
        },
      });

      if (existingOverride) {
        // Update the existing override
        trigger = await prisma.bonus_trigger_types.update({
          where: { id: existingOverride.id },
          data: {
            ...(name !== undefined && { name: name.trim() }),
            ...(points !== undefined && { points }),
            ...(description !== undefined && {
              description: description?.trim() || null,
            }),
            ...(icon !== undefined && { icon: icon?.trim() || null }),
            ...(isActive !== undefined && { is_active: Boolean(isActive) }),
          },
        });
      } else {
        // Create a new override with the league's ID
        trigger = await prisma.bonus_trigger_types.create({
          data: {
            league_id: leagueId,
            name: name !== undefined ? name.trim() : existing.name,
            points: points !== undefined ? points : existing.points,
            description:
              description !== undefined
                ? description?.trim() || null
                : existing.description,
            icon: icon !== undefined ? icon?.trim() || null : existing.icon,
            is_active:
              isActive !== undefined ? Boolean(isActive) : existing.is_active,
          },
        });
      }
    } else {
      // Updating a league-specific trigger (not a system default)
      trigger = await prisma.bonus_trigger_types.update({
        where: { id: triggerId },
        data: {
          ...(name !== undefined && { name: name.trim() }),
          ...(points !== undefined && { points }),
          ...(description !== undefined && {
            description: description?.trim() || null,
          }),
          ...(icon !== undefined && { icon: icon?.trim() || null }),
          ...(isActive !== undefined && { is_active: Boolean(isActive) }),
        },
      });
    }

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

  // Find the trigger
  const existing = await prisma.bonus_trigger_types.findFirst({
    where: {
      id: triggerId,
      OR: [{ league_id: leagueId }, { league_id: SYSTEM_DEFAULT_LEAGUE_ID }],
    },
  });

  if (!existing) {
    return NextResponse.json(
      { error: "Trigger type not found" },
      { status: 404 }
    );
  }

  const isSystemDefault = existing.league_id === SYSTEM_DEFAULT_LEAGUE_ID;

  if (isSystemDefault) {
    // Cannot delete system defaults
    return NextResponse.json(
      { error: "System default triggers cannot be deleted" },
      { status: 403 }
    );
  }

  // Check if this is an override of a system default
  const systemDefault = await prisma.bonus_trigger_types.findFirst({
    where: {
      league_id: SYSTEM_DEFAULT_LEAGUE_ID,
      name: existing.name,
    },
  });

  try {
    if (systemDefault) {
      // This is an override - hard delete to revert to system default
      await prisma.bonus_trigger_types.delete({
        where: { id: triggerId },
      });

      return NextResponse.json({
        success: true,
        revertedToDefault: true,
        message: "Override removed. Trigger reverted to system default.",
      });
    } else {
      // Custom league trigger - soft delete by setting is_active to false
      await prisma.bonus_trigger_types.update({
        where: { id: triggerId },
        data: { is_active: false },
      });

      return NextResponse.json({
        success: true,
        revertedToDefault: false,
      });
    }
  } catch (error) {
    console.error("Error deleting bonus trigger:", error);
    return NextResponse.json(
      { error: "Failed to delete bonus trigger" },
      { status: 500 }
    );
  }
}
