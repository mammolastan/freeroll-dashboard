// app/api/checkin/[token]/players/arrival-status/route.ts
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { RawQueryResult } from "@/types";
import { emitPlayerJoined } from "@/lib/socketServer";

// Update arrival status for a checked-in player
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;
    const body = await request.json();
    const { player_uid, arrival_status } = body;

    if (!player_uid) {
      return NextResponse.json(
        { error: "Player UID is required" },
        { status: 400 }
      );
    }

    // Validate arrival_status
    if (arrival_status && arrival_status !== 'already_here' && arrival_status !== 'omw') {
      return NextResponse.json(
        { error: "Invalid arrival status" },
        { status: 400 }
      );
    }

    // Get tournament by token
    const tournament = await prisma.$queryRaw<RawQueryResult[]>`
      SELECT id FROM tournament_drafts
      WHERE check_in_token = ${token} AND status = 'in_progress'
    `;

    if (!tournament.length) {
      return NextResponse.json(
        { error: "Tournament not found or check-in not available" },
        { status: 404 }
      );
    }

    const tournamentId = tournament[0].id as number;

    // Update the player's arrival status
    await prisma.$queryRaw`
      UPDATE tournament_draft_players
      SET arrival_status = ${arrival_status}
      WHERE tournament_draft_id = ${tournamentId} AND player_uid = ${player_uid}
    `;

    // Show the new status on the TD's screen right away
    emitPlayerJoined(tournamentId, { id: 0, player_name: "", player_uid });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error updating arrival status:", error);
    return NextResponse.json(
      { error: "Failed to update arrival status" },
      { status: 500 }
    );
  }
}
