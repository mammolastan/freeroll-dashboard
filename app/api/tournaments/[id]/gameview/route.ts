// app/api/tournaments/[id]/gameview/route.ts
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Player, GameViewData, TriggerAssignment } from "@/lib/realtime/types";
import { fetchTournamentRealtimeSnapshot } from "@/lib/fetch-tournament-realtime-snapshot";

interface PlayerRow {
  id: number;
  player_name: string;
  player_nickname: string | null;
  player_uid: string | null;
  is_new_player: boolean | number;
  checked_in_at: string | Date | null;
  created_at: string | Date;
  ko_position: number | null;
  placement: number | null;
  hitman_name: string | null;
  photo_url?: string | null;
  ko_report_status: string | null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const tournamentId = parseInt(id);

    if (isNaN(tournamentId)) {
      return NextResponse.json(
        { error: "Invalid tournament ID" },
        { status: 400 }
      );
    }

    const tournament = await fetchTournamentRealtimeSnapshot(tournamentId);

    if (!tournament) {
      return NextResponse.json(
        { error: "Tournament not found" },
        { status: 404 }
      );
    }

    // Fetch players with their photo URLs from the players table
    const playersResult = await prisma.$queryRaw<PlayerRow[]>`
      SELECT
        tdp.id,
        tdp.player_name,
        COALESCE(tdp.player_nickname, p.nickname) as player_nickname,
        tdp.player_uid,
        tdp.is_new_player,
        tdp.checked_in_at,
        tdp.created_at,
        tdp.ko_position,
        tdp.placement,
        tdp.hitman_name,
        tdp.ko_report_status,
        p.photo_url
      FROM tournament_draft_players tdp
      LEFT JOIN players_v2 p ON tdp.player_uid = p.uid
      WHERE tdp.tournament_draft_id = ${tournamentId}
      ORDER BY tdp.created_at ASC
    `;

    // Fetch trigger assignments for this tournament
    const triggerAssignments = await prisma.draft_trigger_assignments.findMany({
      where: { tournament_draft_id: tournamentId },
      include: {
        trigger_type: {
          select: {
            id: true,
            name: true,
            points: true,
            icon: true,
          },
        },
      },
    });

    // Group trigger assignments by draft_player_id
    const triggersByPlayerId = new Map<number, TriggerAssignment[]>();
    for (const assignment of triggerAssignments) {
      const playerId = assignment.draft_player_id;
      if (!triggersByPlayerId.has(playerId)) {
        triggersByPlayerId.set(playerId, []);
      }
      triggersByPlayerId.get(playerId)!.push({
        id: assignment.id,
        triggerTypeId: assignment.trigger_type_id,
        quantity: assignment.quantity,
        triggerType: {
          id: assignment.trigger_type.id,
          name: assignment.trigger_type.name,
          points: assignment.trigger_type.points,
          icon: assignment.trigger_type.icon,
        },
        totalPoints: assignment.trigger_type.points * assignment.quantity,
      });
    }

    // Transform players data
    const players: Player[] = playersResult.map((row) => {
      const isActive = row.ko_position === null;

      return {
        id: row.id,
        name: row.player_name,
        nickname: row.player_nickname,
        uid: row.player_uid,
        is_new_player: Boolean(row.is_new_player),
        checked_in_at: row.checked_in_at ? new Date(row.checked_in_at) : null,
        created_at: new Date(row.created_at),
        is_active: isActive,
        eliminated_at: !isActive && row.ko_position ? new Date() : null, // Approximation
        eliminated_by_player_id: null,
        elimination_position: row.ko_position,
        placement: row.placement,
        photo_url: row.photo_url || null,
        hitman: row.hitman_name
          ? {
            id: null,
            name: row.hitman_name,
            nickname: null,
          }
          : undefined,
        ko_report_status: row.ko_report_status as 'none' | 'pending' | 'approved' | 'rejected' | null,
        trigger_assignments: triggersByPlayerId.get(row.id) || [],
      };
    });

    const gameViewData: GameViewData = {
      tournament,
      players,
    };

    return NextResponse.json(gameViewData);
  } catch (error) {
    console.error("Error fetching game view data:", error);
    return NextResponse.json(
      { error: "Failed to fetch game view data" },
      { status: 500 }
    );
  }
}
