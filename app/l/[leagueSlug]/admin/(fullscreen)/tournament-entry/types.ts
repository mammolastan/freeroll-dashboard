// tournament-entry/types.ts
// Shared types for tournament entry admin screens

import { BlindLevel } from "@/lib/blindLevels";

export interface TournamentDraft {
  id: number;
  tournament_date: string;
  tournament_time?: string;
  director_name: string;
  tournament_director_uid?: string | null;
  title?: string | null;
  venue: string | null;
  venue_id: number | null;
  start_points: number;
  status: "in_progress" | "finalized" | "integrated";
  created_at: string;
  updated_at: string;
  player_count: number;
  remaining_players?: number;
  blind_schedule?: string;
  custom_blind_levels?: string | null;
  period_ids?: string | null;
  allow_chat?: boolean | null;
  allow_self_checkin?: boolean | null;
  game_uid?: string | null;
  // Timer fields
  timer_current_level?: number | null;
  timer_remaining_seconds?: number | null;
  timer_is_running?: boolean | null;
  timer_is_paused?: boolean | null;
  timer_last_updated?: string | null;
  // Blind levels JSON from blind_schedules table
  blind_levels_json?: string | null;
}

export interface VenueOption {
  id: number;
  name: string;
}

export interface Player {
  id: number;
  player_name: string;
  player_uid: string | null;
  is_new_player: boolean;
  hitman_name: string | null;
  ko_position: number | null;
  placement: number | null;
  added_by?: "admin" | "self_checkin";
  checked_in_at?: string;
  arrival_status?: "already_here" | "on_my_way" | null;
  player_nickname?: string | null;
  knockedout_at?: string | null;
  t_assign?: number;
  photo_url?: string | null;
}

export interface LeagueAdmin {
  id: number;
  playerUid: string;
  role: "owner" | "admin";
  firstName: string | null;
  lastName: string | null;
  nickname: string | null;
}

export interface LeagueSchedule {
  id: number;
  name: string;
  description: string;
  levels: BlindLevel[];
  isSystem: boolean;
}

export interface CompetitionPeriod {
  id: number;
  name: string;
  period_type: "monthly" | "quarterly";
  start_date: string;
  end_date: string;
}

export interface PlayerSearchResult {
  Name: string;
  UID: string;
  nickname: string | null;
  TotalGames?: number;
  TotalPoints?: number;
}
