// app/api/competition-periods/reorder/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getLeagueRole, canAccessAdmin } from "@/lib/league-auth";
import { reorderSeasons } from "@/lib/services/seasons";
import { ServiceError } from "@/lib/services/errors";

// POST - Batch update display_order for multiple periods
export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { updates } = body;

    // Validate input
    if (!Array.isArray(updates) || updates.length === 0) {
      return NextResponse.json(
        { error: "Updates must be a non-empty array of {id, display_order}" },
        { status: 400 }
      );
    }

    // Validate each update has required fields
    for (const update of updates) {
      if (typeof update.id !== "number" || typeof update.display_order !== "number") {
        return NextResponse.json(
          { error: "Each update must have numeric id and display_order" },
          { status: 400 }
        );
      }
    }

    // Every period must belong to one league the user can manage
    await reorderSeasons(
      updates,
      async (leagueId) => canAccessAdmin(await getLeagueRole(session.user.uid, leagueId)),
      { playerUid: session.user.uid, source: "admin" }
    );

    return NextResponse.json({ success: true, updated: updates.length });
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error reordering competition periods:", error);
    return NextResponse.json(
      { error: "Failed to reorder competition periods" },
      { status: 500 }
    );
  }
}
