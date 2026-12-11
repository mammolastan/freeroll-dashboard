// app/api/tournament-drafts/[id]/triggers/[assignmentId]/route.ts
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireDraftAdmin } from "@/lib/auth-utils";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

interface RouteParams {
  params: Promise<{ id: string; assignmentId: string }>;
}

// GET /api/tournament-drafts/[id]/triggers/[assignmentId] - Get a single assignment
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, assignmentId } = await params;
    const draftId = parseInt(id);
    const assignmentIdNum = parseInt(assignmentId);

    if (isNaN(draftId) || isNaN(assignmentIdNum)) {
      return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }

    const assignment = await prisma.draft_trigger_assignments.findFirst({
      where: { id: assignmentIdNum, tournament_draft_id: draftId },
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

    if (!assignment) {
      return NextResponse.json(
        { error: "Assignment not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({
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
    });
  } catch (error) {
    console.error("Error fetching assignment:", error);
    return NextResponse.json(
      { error: "Failed to fetch assignment" },
      { status: 500 }
    );
  }
}

// PUT /api/tournament-drafts/[id]/triggers/[assignmentId] - Update quantity
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, assignmentId } = await params;
    const draftId = parseInt(id);
    const assignmentIdNum = parseInt(assignmentId);

    if (isNaN(draftId) || isNaN(assignmentIdNum)) {
      return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }

    // Verify user is admin for this draft's league
    const auth = await requireDraftAdmin(draftId);
    if (auth.error) return auth.error;

    const session = await getServerSession(authOptions);
    const body = await request.json();
    const { quantity } = body;

    if (typeof quantity !== "number" || quantity < 0) {
      return NextResponse.json(
        { error: "Quantity must be a non-negative number" },
        { status: 400 }
      );
    }

    // Verify assignment exists and belongs to this draft
    const existing = await prisma.draft_trigger_assignments.findFirst({
      where: { id: assignmentIdNum, tournament_draft_id: draftId },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Assignment not found" },
        { status: 404 }
      );
    }

    // If quantity is 0, delete the assignment
    if (quantity === 0) {
      await prisma.draft_trigger_assignments.delete({
        where: { id: assignmentIdNum },
      });
      return NextResponse.json({ success: true, deleted: true });
    }

    const assignment = await prisma.draft_trigger_assignments.update({
      where: { id: assignmentIdNum },
      data: {
        quantity,
        assigned_by: session?.user?.uid || existing.assigned_by,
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

    return NextResponse.json({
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
    });
  } catch (error) {
    console.error("Error updating assignment:", error);
    return NextResponse.json(
      { error: "Failed to update assignment" },
      { status: 500 }
    );
  }
}

// DELETE /api/tournament-drafts/[id]/triggers/[assignmentId] - Remove assignment
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id, assignmentId } = await params;
    const draftId = parseInt(id);
    const assignmentIdNum = parseInt(assignmentId);

    if (isNaN(draftId) || isNaN(assignmentIdNum)) {
      return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }

    // Verify user is admin for this draft's league
    const auth = await requireDraftAdmin(draftId);
    if (auth.error) return auth.error;

    // Verify assignment exists and belongs to this draft
    const existing = await prisma.draft_trigger_assignments.findFirst({
      where: { id: assignmentIdNum, tournament_draft_id: draftId },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Assignment not found" },
        { status: 404 }
      );
    }

    await prisma.draft_trigger_assignments.delete({
      where: { id: assignmentIdNum },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting assignment:", error);
    return NextResponse.json(
      { error: "Failed to delete assignment" },
      { status: 500 }
    );
  }
}
