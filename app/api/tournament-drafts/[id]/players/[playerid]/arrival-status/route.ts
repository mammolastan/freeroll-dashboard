// app/api/tournament-drafts/[id]/players/[playerid]/arrival-status/route.ts
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { emitPlayerJoined } from "@/lib/socketServer";
import { logAuditEvent, getClientIP, getAdminScreen, getActorFromSession, withActorMetadata } from "@/lib/auditlog";
import { requireDraftAdmin } from "@/lib/auth-utils";

/**
 * PATCH /api/tournament-drafts/[id]/players/[playerid]/arrival-status
 * Lets the TD mark a player who was "on the way" as here (or undo that).
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; playerid: string }> }
) {
  try {
    const { id, playerid } = await params;
    const draftId = parseInt(id);
    const playerId = parseInt(playerid);

    // Verify user is admin for this draft's league
    const auth = await requireDraftAdmin(draftId);
    if (auth.error) return auth.error;

    const { arrival_status } = await request.json();
    if (arrival_status !== "already_here" && arrival_status !== "omw") {
      return NextResponse.json(
        { error: "Invalid arrival status" },
        { status: 400 }
      );
    }

    // Being admin of this game gives no rights over players in other games
    const player = await prisma.tournamentDraftPlayer.findFirst({
      where: { id: playerId, tournament_draft_id: draftId },
      select: { player_name: true, player_nickname: true, arrival_status: true },
    });
    if (!player) {
      return NextResponse.json({ error: "Player not found" }, { status: 404 });
    }

    await prisma.tournamentDraftPlayer.update({
      where: { id: playerId },
      data: { arrival_status },
    });

    try {
      const actor = getActorFromSession(auth.session);
      await logAuditEvent({
        tournamentId: draftId,
        actionType: "ARRIVAL_STATUS_CHANGED",
        actionCategory: "ADMIN",
        actorId: null,
        actorName: actor.actorName,
        targetPlayerId: playerId,
        targetPlayerName: player.player_nickname || player.player_name,
        previousValue: { arrivalStatus: player.arrival_status },
        newValue: { arrivalStatus: arrival_status },
        metadata: withActorMetadata(actor, {
          adminScreen: getAdminScreen(request),
        }),
        ipAddress: getClientIP(request),
      });
    } catch (auditError) {
      console.error("Audit logging failed:", auditError);
    }

    // Update every open screen
    emitPlayerJoined(draftId, {
      id: playerId,
      player_name: player.player_name,
      player_uid: null,
    });

    return NextResponse.json({ success: true, playerId, arrival_status });
  } catch (error) {
    console.error("Error updating arrival status:", error);
    return NextResponse.json(
      { error: "Failed to update arrival status" },
      { status: 500 }
    );
  }
}
