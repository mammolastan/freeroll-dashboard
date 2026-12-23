// app/api/tournament-drafts/[id]/revert/route.ts

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { logAuditEvent, getClientIP, getAuditSession, getActorFromSession, withActorMetadata } from "@/lib/auditlog";
import { requireDraftAdmin } from "@/lib/auth-utils";
import { cancelResultEmails } from "@/lib/services/result-emails";
import { checkBadgesSoon } from "@/lib/services/badge-checks";

interface DraftTournament {
  id: number;
  status: string;
  game_uid: string | null;
  tournament_date: Date;
  venue: string;
  director_name: string;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const draftId = parseInt(id);
  const ipAddress = getClientIP(request);

  // Verify user is admin for this draft's league
  const auth = await requireDraftAdmin(draftId);
  if (auth.error) return auth.error;

  try {

    if (isNaN(draftId)) {
      return NextResponse.json(
        { error: "Invalid tournament ID" },
        { status: 400 }
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      // 1. Get tournament draft details
      const draftResult = await tx.$queryRaw<DraftTournament[]>`
        SELECT * FROM tournament_drafts 
        WHERE id = ${draftId} AND status = 'integrated'
      `;

      if (draftResult.length === 0) {
        throw new Error("Tournament draft not found or not integrated");
      }

      const draft = draftResult[0];

      if (!draft.game_uid) {
        throw new Error("No game_uid found for this tournament");
      }

      console.log(`=== REVERT PROCESS ===`);
      console.log(`Draft ID: ${draftId}, Game UID: ${draft.game_uid}`);

      // 2. Get game record and all appearances for this game
      const game = await tx.games.findUnique({
        where: { uid: draft.game_uid },
        include: {
          appearances: {
            include: {
              players_v2: true
            }
          }
        }
      });

      if (!game) {
        throw new Error(`Game not found with uid: ${draft.game_uid}`);
      }

      // Build integrated entries from appearances for audit logging
      const integratedEntries = await Promise.all(
        game.appearances.map(async (a) => {
          // Count knockouts for this player in this game
          const knockoutCount = await tx.knockouts.count({
            where: { game_id: game.id, hitman: a.player_id }
          });
          return {
            id: a.player_id,
            name: `${a.players_v2.first_name || ''} ${a.players_v2.last_name || ''}`.trim(),
            uid: a.players_v2.uid,
            placement: a.placement || 0,
            knockouts: knockoutCount,
            hitman: null as string | null,
          };
        })
      );

      console.log(
        `Found ${integratedEntries.length} integrated entries to revert`
      );

      // 3. Delete knockouts, appearances, then the game record.
      // The players stay, also those whose only game this was: they may have an
      // account or be in another tournament, and new players exist from check-in
      // on. The draft keeps pointing to them, so finalizing again reuses them.
      // (Schema doesn't have cascade delete, so we must delete manually)
      await tx.knockouts.deleteMany({
        where: { game_id: game.id }
      });
      console.log(`Deleted knockouts for game ${game.id}`);

      await tx.appearances.deleteMany({
        where: { game_id: game.id }
      });
      console.log(`Deleted appearances for game ${game.id}`);

      // Delete game_periods records
      await tx.$executeRaw`
        DELETE FROM game_periods WHERE game_id = ${game.id}
      `;
      console.log(`Deleted game_periods for game ${game.id}`);

      await tx.games.delete({
        where: { uid: draft.game_uid }
      });

      console.log(`Deleted game record`);
      const deleteResult = integratedEntries.length; // For backward compat with audit log

      // 4. Reset tournament draft status and clear integration fields
      await tx.$queryRaw`
        UPDATE tournament_drafts
        SET
          status = 'in_progress',
          game_uid = NULL,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ${draftId}
      `;

      console.log("Tournament draft status reset to in_progress");

      return {
        success: true,
        message: "Tournament integration reverted successfully",
        entriesDeleted: deleteResult,
        revertedFrom: {
          gameUID: draft.game_uid,
        },
        // Additional data for audit logging
        _auditData: {
          leagueId: game.league_id,
          integratedEntries,
        },
      };
    });

    console.log("Tournament revert completed successfully:", result);

    await cancelResultEmails(draftId);
    checkBadgesSoon(result._auditData.leagueId, result._auditData.integratedEntries.map((entry) => entry.uid));

    // Audit logging - run after transaction succeeds
    const session = await getAuditSession();
    const actor = getActorFromSession(session);
    try {
      // Build the list of players whose result was removed
      const playersRemoved = result._auditData.integratedEntries.map(
        (e: { id: number; name: string; uid: string; placement: number; knockouts: number }) => ({
          playerUid: e.uid,
          playerName: e.name,
          placement: e.placement,
          knockouts: e.knockouts,
        })
      );

      // Calculate total points that were removed (approximate based on placement points)
      const totalPointsRemoved = playersRemoved.reduce(
        (sum: number, p: { placement: number }) => {
          // Replicate points calculation
          let points = 0;
          if (p.placement === 1) points = 10;
          else if (p.placement === 2) points = 7;
          else if (p.placement >= 3 && p.placement <= 8) points = 9 - p.placement;
          return sum + points;
        },
        0
      );

      await logAuditEvent({
        tournamentId: draftId,
        actionType: "TOURNAMENT_REVERTED",
        actionCategory: "ADMIN",
        actorId: null,
        actorName: actor.actorName,
        targetPlayerId: null,
        targetPlayerName: null,
        previousValue: {
          status: "integrated",
          gameUid: result.revertedFrom.gameUID,
          playerCount: playersRemoved.length,
          totalPointsAwarded: totalPointsRemoved,
        },
        newValue: {
          status: "in_progress",
          gameUid: null,
        },
        metadata: withActorMetadata(actor, {
          playersRemoved,
          entriesDeleted: result.entriesDeleted,
        }),
        ipAddress,
      });
    } catch (auditError) {
      console.error("Audit logging failed:", auditError);
      // Don't throw - allow main operation to succeed
    }

    // Remove internal audit data before returning response
    const { _auditData, ...responseData } = result;
    return NextResponse.json(responseData);
  } catch (error) {
    console.error("Revert error:", error);
    return NextResponse.json(
      {
        error: "Revert failed",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
