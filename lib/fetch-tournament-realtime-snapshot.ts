// lib/fetch-tournament-realtime-snapshot.ts
// Single source for tournament row → Tournament (gameview API, Socket.IO joinRoom, broadcasts).

import { prisma } from "@/lib/prisma";
import { getLeagueConfig } from "@/lib/league-config";
import type { Tournament } from "@/lib/realtime/types";
import { weatherLocation } from "@/lib/weather-location.mjs";

interface TournamentDraftRow {
  id: number;
  custom_title: string | null;
  default_title: string;
  tournament_date: string | Date;
  tournament_time: unknown;
  venue: string | null;
  latitude: unknown;
  longitude: unknown;
  status: string;
  start_points: number;
  director_name: string | null;
  league_id: number;
  allow_chat: boolean | null | number;
  allow_self_checkin: boolean | null | number;
  game_started: boolean | number;
  timer_current_level: number | null;
  self_checkin_cutoff_level: number | null;
}

function normalizeTournamentTime(raw: unknown): string | null {
  if (raw == null) return null;
  if (Buffer.isBuffer(raw)) return raw.toString("utf-8");
  return String(raw);
}

export async function fetchTournamentRealtimeSnapshot(
  tournamentId: number
): Promise<Tournament | null> {
  const tournamentResult = await prisma.$queryRaw<TournamentDraftRow[]>`
    SELECT
      td.id,
      td.title as custom_title,
      CONCAT(
        COALESCE(v.name, 'Tournament'),
        ' - ',
        DATE_FORMAT(td.tournament_date, '%m/%d/%Y')
      ) as default_title,
      td.tournament_date,
      td.tournament_time,
      v.name as venue,
      v.latitude,
      v.longitude,
      td.status,
      td.start_points,
      td.director_name,
      td.league_id,
      td.allow_chat,
      td.allow_self_checkin,
      td.game_started,
      td.timer_current_level,
      bs.self_checkin_cutoff_level
    FROM tournament_drafts td
    LEFT JOIN venues v ON td.venue_id = v.id
    LEFT JOIN blind_schedules bs ON td.blind_schedule = bs.id
    WHERE td.id = ${tournamentId}
  `;

  if (!tournamentResult?.length) return null;

  const row = tournamentResult[0];
  const leagueConfig = await getLeagueConfig(Number(row.league_id));

  const effectiveAllowChat =
    row.allow_chat === null || row.allow_chat === undefined
      ? leagueConfig.gameDefaults.allowChat
      : Boolean(row.allow_chat);

  const effectiveAllowSelfCheckin =
    row.allow_self_checkin === null || row.allow_self_checkin === undefined
      ? leagueConfig.gameDefaults.allowSelfCheckIn
      : Boolean(row.allow_self_checkin);

  // Use custom title if set, otherwise use default (Venue - Date)
  const title = row.custom_title && row.custom_title.trim()
    ? String(row.custom_title)
    : row.default_title != null ? String(row.default_title) : "Tournament";

  return {
    id: row.id,
    title,
    date: new Date(row.tournament_date),
    time: normalizeTournamentTime(row.tournament_time),
    venue: row.venue != null ? String(row.venue) : null,
    status: (row.status as Tournament["status"]) || "active",
    max_players: null,
    start_points: Number(row.start_points) || 0,
    td: row.director_name ? String(row.director_name) : null,
    timezone: leagueConfig.timezone,
    weather_location: weatherLocation(row.latitude, row.longitude),
    allow_chat: effectiveAllowChat,
    allow_self_checkin: effectiveAllowSelfCheckin,
    game_started: Boolean(row.game_started),
    defaultTDMessage: leagueConfig.gameDefaults.defaultTDMessage || '',
    currentLevel: row.timer_current_level != null ? Number(row.timer_current_level) : 1,
    selfCheckinCutoffLevel: row.self_checkin_cutoff_level != null ? Number(row.self_checkin_cutoff_level) : null,
  };
}
