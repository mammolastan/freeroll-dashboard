// app/api/tournament-drafts/[id]/knockout-reports/route.ts
// GET - Get all pending knockout reports for a tournament (TD only)
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { RawQueryResult } from "@/types";

interface PendingReport {
  victim_player_id: number;
  victim_name: string;
  victim_uid: string | null;
  hitman_uid: string | null;
  hitman_name: string | null;
  reporter_uid: string;
  reporter_name: string | null;
  reported_at: string;
  projected_ko_position: number;
  projected_placement: string;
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

    // Verify tournament exists
    const tournament = await prisma.$queryRaw<RawQueryResult[]>`
      SELECT id FROM tournament_drafts WHERE id = ${tournamentId}
    `;

    if (!tournament.length) {
      return NextResponse.json(
        { error: "Tournament not found" },
        { status: 404 }
      );
    }

    // Get total player count and current max KO position for projected calculations
    const statsResult = await prisma.$queryRaw<RawQueryResult[]>`
      SELECT
        COUNT(*) as total_players,
        COALESCE(MAX(ko_position), 0) as max_ko_position
      FROM tournament_draft_players
      WHERE tournament_draft_id = ${tournamentId}
    `;
    const totalPlayers = Number(statsResult[0]?.total_players || 0);
    const currentMaxKoPosition = Number(statsResult[0]?.max_ko_position || 0);

    // Get all pending knockout reports with hitman and reporter name lookups
    const pendingReports = await prisma.$queryRaw<RawQueryResult[]>`
      SELECT
        v.id as victim_player_id,
        v.player_name as victim_name,
        v.player_nickname as victim_nickname,
        v.player_uid as victim_uid,
        v.ko_report_hitman_uid,
        v.ko_reporter_uid,
        v.ko_reported_at,
        h.player_name as hitman_name,
        h.player_nickname as hitman_nickname,
        r.player_name as reporter_name,
        r.player_nickname as reporter_nickname
      FROM tournament_draft_players v
      LEFT JOIN tournament_draft_players h
        ON h.tournament_draft_id = v.tournament_draft_id
        AND h.player_uid = v.ko_report_hitman_uid
      LEFT JOIN tournament_draft_players r
        ON r.tournament_draft_id = v.tournament_draft_id
        AND r.player_uid = v.ko_reporter_uid
      WHERE v.tournament_draft_id = ${tournamentId}
        AND v.ko_report_status = 'pending'
      ORDER BY v.ko_reported_at ASC
    `;

    // Helper to format placement with ordinal suffix
    function formatPlacement(n: number): string {
      const s = ["th", "st", "nd", "rd"];
      const v = n % 100;
      return n + (s[(v - 20) % 10] || s[v] || s[0]) + " place";
    }

    const reports: PendingReport[] = pendingReports.map((row, index) => {
      // Reports are ordered by time (oldest first), so first report gets next KO position
      const projectedKoPosition = currentMaxKoPosition + index + 1;
      // Placement = total_players - ko_position + 1
      const projectedPlacement = totalPlayers - projectedKoPosition + 1;

      return {
        victim_player_id: Number(row.victim_player_id),
        victim_name: row.victim_nickname
          ? String(row.victim_nickname)
          : String(row.victim_name),
        victim_uid: row.victim_uid ? String(row.victim_uid) : null,
        hitman_uid: row.ko_report_hitman_uid
          ? String(row.ko_report_hitman_uid)
          : null,
        hitman_name: row.hitman_nickname
          ? String(row.hitman_nickname)
          : row.hitman_name
          ? String(row.hitman_name)
          : null,
        reporter_uid: String(row.ko_reporter_uid),
        reporter_name: row.reporter_nickname
          ? String(row.reporter_nickname)
          : row.reporter_name
          ? String(row.reporter_name)
          : null,
        reported_at:
          row.ko_reported_at instanceof Date
            ? row.ko_reported_at.toISOString()
            : String(row.ko_reported_at),
        projected_ko_position: projectedKoPosition,
        projected_placement: formatPlacement(projectedPlacement),
      };
    });

    return NextResponse.json({ reports });
  } catch (error) {
    console.error("Error fetching knockout reports:", error);
    return NextResponse.json(
      { error: "Failed to fetch knockout reports" },
      { status: 500 }
    );
  }
}
