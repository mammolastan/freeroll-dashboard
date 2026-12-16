import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { v4 as uuidv4 } from "uuid";
import { getDisplayName, parseName } from "@/lib/playerUtils";
import { getLeagueIdBySlug } from "@/lib/league-utils";

export async function POST(request: NextRequest) {
  try {
    const { email, password, name, existingPlayerUid, phone_number, sms_opt_in, leagueSlug } = await request.json();

    // Validation
    if (!email || !password) {
      return NextResponse.json(
        { error: "Email and password are required" },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters" },
        { status: 400 }
      );
    }

    // Get league ID if leagueSlug provided
    let leagueId: number | null = null;
    if (leagueSlug) {
      leagueId = await getLeagueIdBySlug(leagueSlug);
      if (!leagueId) {
        return NextResponse.json(
          { error: "League not found" },
          { status: 404 }
        );
      }
    }

    const normalizedEmail = email.toLowerCase().trim();

    // Check if email already registered in this league (or globally if no league)
    const existingUser = await prisma.players_v2.findFirst({
      where: {
        email: normalizedEmail,
        ...(leagueId ? { league_id: leagueId } : {}),
      },
    });

    if (existingUser) {
      return NextResponse.json(
        { error: "Email already registered" },
        { status: 409 }
      );
    }

    // Hash password
    const password_hash = await bcrypt.hash(password, 12);

    let player;

    if (existingPlayerUid) {
      // Claiming an existing player record
      const existingPlayer = await prisma.players_v2.findUnique({
        where: { uid: existingPlayerUid },
      });

      if (!existingPlayer) {
        return NextResponse.json(
          { error: "Player not found" },
          { status: 404 }
        );
      }

      if (existingPlayer.email) {
        return NextResponse.json(
          { error: "This player already has an account" },
          { status: 409 }
        );
      }

      // Claiming a name is unverified, so it must never hand over a league role
      const heldRole = await prisma.league_roles.findFirst({
        where: { player_uid: existingPlayerUid },
        select: { id: true },
      });

      if (heldRole) {
        return NextResponse.json(
          {
            error:
              "This player is a league admin, so the profile can't be claimed here. Ask the league owner to add your email to your player profile, then use Forgot Password to sign in.",
          },
          { status: 403 }
        );
      }

      // Update existing player with auth info
      player = await prisma.players_v2.update({
        where: { uid: existingPlayerUid },
        data: {
          email: normalizedEmail,
          password_hash,
          phone_number: phone_number?.trim() || null,
          sms_opt_in: !!sms_opt_in,
          sms_opted_in_at: sms_opt_in ? new Date() : null,
        },
      });
    } else {
      // Creating a brand new player
      if (!name || name.trim().length < 2) {
        return NextResponse.json(
          { error: "Name is required for new players" },
          { status: 400 }
        );
      }

      const { first_name, last_name } = parseName(name);

      player = await prisma.players_v2.create({
        data: {
          uid: uuidv4(),
          first_name,
          last_name,
          email: normalizedEmail,
          password_hash,
          phone_number: phone_number?.trim() || null,
          sms_opt_in: !!sms_opt_in,
          sms_opted_in_at: sms_opt_in ? new Date() : null,
          league_id: leagueId,
        },
      });
    }

    return NextResponse.json({
      success: true,
      player: {
        uid: player.uid,
        name: getDisplayName(player),
        email: player.email,
        nickname: player.nickname,
      },
    });
  } catch (error) {
    console.error("Registration error:", error);
    return NextResponse.json({ error: "Registration failed" }, { status: 500 });
  }
}
