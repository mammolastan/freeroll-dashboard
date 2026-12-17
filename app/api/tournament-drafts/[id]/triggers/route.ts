// app/api/tournament-drafts/[id]/triggers/route.ts
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDraftAdmin } from "@/lib/auth-utils";
import { mergeBonusTriggers } from "@/lib/bonus-triggers";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

// GET /api/tournament-drafts/[id]/triggers - List all trigger assignments for this draft
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const draftId = parseInt(id);

    if (isNaN(draftId)) {
      return NextResponse.json({ error: "Invalid draft ID" }, { status: 400 });
    }

    // Get all trigger assignments for this draft with trigger type details
    const assignments = await prisma.draft_trigger_assignments.findMany({
      where: { tournament_draft_id: draftId },
      include: {
        trigger_type: {
          select: {
            id: true,
            name: true,
            points: true,
            icon: true,
            description: true,
          },
        },
      },
      orderBy: { assigned_at: "desc" },
    });

    const mappedAssignments = assignments.map((a) => ({
      id: a.id,
      draftPlayerId: a.draft_player_id,
      triggerTypeId: a.trigger_type_id,
      quantity: a.quantity,
      assignedBy: a.assigned_by,
      assignedAt: a.assigned_at.toISOString(),
      triggerType: {
        id: a.trigger_type.id,
        name: a.trigger_type.name,
        points: a.trigger_type.points,
        icon: a.trigger_type.icon,
        description: a.trigger_type.description,
      },
      totalPoints: a.trigger_type.points * a.quantity,
    }));

    return NextResponse.json({ assignments: mappedAssignments });
  } catch (error) {
    console.error("Error fetching trigger assignments:", error);
    return NextResponse.json(
      { error: "Failed to fetch trigger assignments" },
      { status: 500 }
    );
  }
}

// POST /api/tournament-drafts/[id]/triggers - Assign a trigger to a player
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const draftId = parseInt(id);

    if (isNaN(draftId)) {
      return NextResponse.json({ error: "Invalid draft ID" }, { status: 400 });
    }

    // Verify user is admin for this draft's league
    const auth = await requireDraftAdmin(draftId);
    if (auth.error) return auth.error;

    const session = await getServerSession(authOptions);
    const body = await request.json();
    const { draftPlayerId, triggerTypeId, quantity = 1 } = body;

    // Validate required fields
    if (!draftPlayerId || !triggerTypeId) {
      return NextResponse.json(
        { error: "draftPlayerId and triggerTypeId are required" },
        { status: 400 }
      );
    }

    if (typeof quantity !== "number" || quantity < 1) {
      return NextResponse.json(
        { error: "Quantity must be a positive number" },
        { status: 400 }
      );
    }

    // Verify the player exists in this draft
    const player = await prisma.tournamentDraftPlayer.findFirst({
      where: { id: draftPlayerId, tournament_draft_id: draftId },
    });
    if (!player) {
      return NextResponse.json(
        { error: "Player not found in this draft" },
        { status: 404 }
      );
    }

    // Verify the trigger is one this league offers: its own, or a system one
    // (league_id = null) that the league has not replaced with its own copy
    const candidates = await prisma.bonus_trigger_types.findMany({
      where: { OR: [{ league_id: auth.leagueId }, { league_id: null }] },
      select: { id: true, league_id: true, name: true, is_active: true },
    });
    const isOffered = mergeBonusTriggers(candidates, auth.leagueId).some(
      ({ trigger }) => trigger.id === triggerTypeId && trigger.is_active
    );
    if (!isOffered) {
      return NextResponse.json(
        { error: "Trigger type not found or inactive" },
        { status: 404 }
      );
    }

    // Check if assignment already exists for this player and trigger type
    const existingAssignment = await prisma.draft_trigger_assignments.findFirst(
      {
        where: {
          tournament_draft_id: draftId,
          draft_player_id: draftPlayerId,
          trigger_type_id: triggerTypeId,
        },
      }
    );

    let assignment;
    if (existingAssignment) {
      // Update the quantity
      assignment = await prisma.draft_trigger_assignments.update({
        where: { id: existingAssignment.id },
        data: {
          quantity: existingAssignment.quantity + quantity,
          assigned_by: session?.user?.uid || null,
        },
        include: {
          trigger_type: {
            select: {
              id: true,
              name: true,
              points: true,
              icon: true,
              description: true,
            },
          },
        },
      });
    } else {
      // Create new assignment
      assignment = await prisma.draft_trigger_assignments.create({
        data: {
          tournament_draft_id: draftId,
          draft_player_id: draftPlayerId,
          trigger_type_id: triggerTypeId,
          quantity,
          assigned_by: session?.user?.uid || null,
        },
        include: {
          trigger_type: {
            select: {
              id: true,
              name: true,
              points: true,
              icon: true,
              description: true,
            },
          },
        },
      });
    }

    return NextResponse.json(
      {
        assignment: {
          id: assignment.id,
          draftPlayerId: assignment.draft_player_id,
          triggerTypeId: assignment.trigger_type_id,
          quantity: assignment.quantity,
          assignedBy: assignment.assigned_by,
          assignedAt: assignment.assigned_at.toISOString(),
          triggerType: {
            id: assignment.trigger_type.id,
            name: assignment.trigger_type.name,
            points: assignment.trigger_type.points,
            icon: assignment.trigger_type.icon,
            description: assignment.trigger_type.description,
          },
          totalPoints: assignment.trigger_type.points * assignment.quantity,
        },
      },
      { status: existingAssignment ? 200 : 201 }
    );
  } catch (error) {
    console.error("Error assigning trigger:", error);
    return NextResponse.json(
      { error: "Failed to assign trigger" },
      { status: 500 }
    );
  }
}
