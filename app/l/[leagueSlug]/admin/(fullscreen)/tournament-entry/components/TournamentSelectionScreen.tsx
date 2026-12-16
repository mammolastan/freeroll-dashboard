// tournament-entry/components/TournamentSelectionScreen.tsx
"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useSession } from "next-auth/react";
import {
  Users,
  Trophy,
  Calendar,
  MapPin,
  User,
  Plus,
  X,
  Play,
  Pause,
  Clock,
} from "lucide-react";
import { formatGameDate, formatTime } from "@/lib/utils";
import { socket } from "@/lib/socketClient";
import { CreateTournamentModal } from "./CreateTournamentModal";
import type { TournamentDraft, LeagueAdmin } from "../types";
import styles from "./TournamentSelectionScreen.module.css";

interface TournamentSelectionScreenProps {
  onSelectTournament: (tournament: TournamentDraft) => void;
}

export function TournamentSelectionScreen({
  onSelectTournament,
}: TournamentSelectionScreenProps) {
  const { data: session } = useSession();

  // Tournament list state
  const [tournaments, setTournaments] = useState<TournamentDraft[]>([]);
  const [loadingTournaments, setLoadingTournaments] = useState(false);
  const [displayCount, setDisplayCount] = useState(8);
  const [showLoadMore, setShowLoadMore] = useState(false);

  // Create modal state
  const [showCreateModal, setShowCreateModal] = useState(false);

  // League admins for director display names
  const [leagueAdmins, setLeagueAdmins] = useState<LeagueAdmin[]>([]);

  // League game defaults
  const [leagueGameDefaults, setLeagueGameDefaults] = useState({
    allowChat: true,
    allowSelfCheckIn: true,
    defaultStartPoints: 0,
  });

  // Load tournaments list
  const loadTournaments = useCallback(async () => {
    setLoadingTournaments(true);
    try {
      const response = await fetch("/api/tournament-drafts");
      if (!response.ok) throw new Error("Failed to load tournaments");

      const data = await response.json();
      setTournaments(data);
      setDisplayCount(8);
    } catch (error) {
      console.error("Error loading tournaments:", error);
      alert("Failed to load tournaments");
    } finally {
      setLoadingTournaments(false);
    }
  }, []);

  // Load league admins for director display names
  const loadLeagueAdmins = useCallback(async () => {
    const leagueSlug = session?.user?.leagueSlug;
    if (!leagueSlug) return;

    try {
      const res = await fetch(`/api/${leagueSlug}/admins`);
      if (res.ok) {
        const data = await res.json();
        setLeagueAdmins(data.admins || []);
      }
    } catch (err) {
      console.error("Failed to fetch league admins:", err);
    }
  }, [session?.user?.leagueSlug]);

  // Fetch league game defaults on mount
  useEffect(() => {
    async function fetchLeagueConfig() {
      try {
        const res = await fetch("/api/config");
        if (res.ok) {
          const data = await res.json();
          if (data.gameDefaults) {
            setLeagueGameDefaults({
              allowChat: data.gameDefaults.allowChat ?? true,
              allowSelfCheckIn: data.gameDefaults.allowSelfCheckIn ?? true,
              defaultStartPoints: data.gameDefaults.defaultStartPoints ?? 0,
            });
          }
        }
      } catch (err) {
        console.error("Failed to fetch league config:", err);
      }
    }
    fetchLeagueConfig();
  }, []);

  // Load tournaments and admins on mount
  useEffect(() => {
    loadTournaments();
    loadLeagueAdmins();
  }, [loadTournaments, loadLeagueAdmins]);

  // Poll for tournament data every 30 seconds when there are in_progress tournaments
  useEffect(() => {
    const hasInProgressTournament = tournaments.some(
      (t) => t.status === "in_progress"
    );
    if (!hasInProgressTournament) return;

    const pollInterval = setInterval(async () => {
      try {
        const response = await fetch("/api/tournament-drafts");
        if (response.ok) {
          setTournaments(await response.json());
        }
      } catch (error) {
        console.error("Error polling tournaments:", error);
      }
    }, 30000);

    return () => clearInterval(pollInterval);
  }, [tournaments.length]);

  // Update showLoadMore when tournaments change
  useEffect(() => {
    setShowLoadMore(tournaments.length > displayCount);
  }, [tournaments.length, displayCount]);

  // Helper to get director display name with nickname
  const getDirectorDisplayName = (tournament: TournamentDraft): string => {
    if (!tournament.tournament_director_uid) {
      return tournament.director_name || "No director";
    }
    const admin = leagueAdmins.find(
      (a) => a.playerUid === tournament.tournament_director_uid
    );
    if (!admin) {
      return tournament.director_name || "No director";
    }
    const fullName = `${admin.firstName || ""} ${admin.lastName || ""}`.trim();
    if (admin.nickname && fullName) {
      return `${fullName} (${admin.nickname})`;
    }
    return admin.nickname || fullName || tournament.director_name || "No director";
  };

  // Format seconds as MM:SS
  const formatTimerDisplay = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  // Get current blind level info from JSON
  const getCurrentBlinds = (
    tournament: TournamentDraft
  ): { smallBlind: number; bigBlind: number } | null => {
    if (!tournament.blind_levels_json || !tournament.timer_current_level) return null;
    try {
      const levels = JSON.parse(tournament.blind_levels_json) as Array<{
        level: number;
        smallBlind: number;
        bigBlind: number;
        isbreak?: boolean;
      }>;
      const currentLevel = levels.find(
        (l) => l.level === tournament.timer_current_level
      );
      if (currentLevel && !currentLevel.isbreak) {
        return { smallBlind: currentLevel.smallBlind, bigBlind: currentLevel.bigBlind };
      }
      return null;
    } catch {
      return null;
    }
  };

  // Handle timer pause/resume from card
  const handleCardTimerToggle = (tournamentId: number, isPaused: boolean) => {
    if (isPaused) {
      socket.emit("timer:resume", { tournamentId });
    } else {
      socket.emit("timer:pause", { tournamentId });
    }
    // Refresh tournaments after a short delay to get updated state
    setTimeout(() => {
      loadTournaments();
    }, 500);
  };

  // Delete tournament
  const deleteTournament = async (tournamentId: number, tournamentName: string) => {
    if (
      !confirm(
        `Are you sure you want to delete the tournament "${tournamentName}"?\n\nThis will permanently delete the tournament and all its players. This action cannot be undone.`
      )
    ) {
      return;
    }

    try {
      const response = await fetch(`/api/tournament-drafts/${tournamentId}`, {
        method: "DELETE",
      });

      if (response.ok) {
        setTournaments(tournaments.filter((t) => t.id !== tournamentId));
        alert("Tournament deleted successfully");
      } else {
        const error = await response.json();
        throw new Error(error.error || "Failed to delete tournament");
      }
    } catch (error) {
      console.error("Error deleting tournament:", error);
      alert(
        `Failed to delete tournament: ${error instanceof Error ? error.message : "Unknown error"}`
      );
    }
  };

  // Handle load more
  const handleLoadMore = () => {
    setDisplayCount((prev) => prev + 8);
  };

  // Handle tournament selection
  const handleSelectTournament = (tournament: TournamentDraft) => {
    onSelectTournament(tournament);
  };

  // Handle tournament created - auto-navigate to the new tournament
  const handleTournamentCreated = (tournament: TournamentDraft) => {
    onSelectTournament(tournament);
  };

  return (
    <div className={styles.welcomeContainer}>
      {/* Header */}
      <div className={styles.header}>
        <h1 className={styles.headerTitle}>Tournament Entry System</h1>
        <button
          onClick={() => setShowCreateModal(true)}
          className={styles.createButton}
        >
          <Plus size={16} />
          Create New Tournament
        </button>
      </div>

      {/* Tournament List */}
      <div className={styles.tournamentList}>
        {loadingTournaments ? (
          <div className={styles.loadingState}>
            <div className={styles.loadingSpinner}></div>
            <p className={styles.loadingText}>Loading tournaments...</p>
          </div>
        ) : tournaments.length === 0 ? (
          <div className={styles.emptyState}>
            <Trophy className={styles.emptyStateIcon} />
            <p className={styles.emptyStateText}>No tournament drafts found.</p>
            <p className={styles.emptyStateSubtext}>
              Click &quot;Create New Tournament&quot; to get started.
            </p>
          </div>
        ) : (
          <>
            {tournaments.slice(0, displayCount).map((tournament) => (
              <div
                key={tournament.id}
                className={styles.tournamentCard}
                onClick={() => handleSelectTournament(tournament)}
              >
                <div className={styles.tournamentId}>#{tournament.id}</div>
                <div className={styles.tournamentContent}>
                  <div className={styles.tournamentMain}>
                    <div className={styles.tournamentInfo}>
                      {tournament.title && (
                        <div className={styles.tournamentTitle}>
                          {tournament.title}
                        </div>
                      )}
                      <div className={styles.tournamentDate}>
                        <Calendar className={styles.tournamentDateIcon} />
                        {formatGameDate(tournament.tournament_date || "")}
                        {formatTime(tournament.tournament_time) && (
                          <span className={styles.tournamentTime}>
                            {formatTime(tournament.tournament_time)}
                          </span>
                        )}
                      </div>
                      <div className={styles.tournamentVenue}>
                        <MapPin className={styles.tournamentVenueIcon} />
                        {tournament.venue}
                      </div>
                    </div>

                    <div className={styles.tournamentMeta}>
                      <div className={styles.tournamentMetaItem}>
                        <Users className={styles.tournamentMetaIcon} />
                        {tournament.status === "in_progress" &&
                        tournament.remaining_players !== undefined
                          ? `${tournament.remaining_players}/${tournament.player_count}`
                          : `${tournament.player_count} players`}
                      </div>
                      <div className={styles.tournamentMetaItem}>
                        <User className={styles.tournamentMetaIcon} />
                        {getDirectorDisplayName(tournament)}
                      </div>
                    </div>
                  </div>

                  <div
                    className={styles.tournamentActions}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {/* Timer display for in_progress tournaments */}
                    {tournament.status === "in_progress" &&
                      tournament.timer_remaining_seconds != null &&
                      (() => {
                        const remainingTime = tournament.timer_remaining_seconds;
                        const isRunning =
                          tournament.timer_is_running && !tournament.timer_is_paused;
                        const currentBlinds = getCurrentBlinds(tournament);
                        const timeColorClass =
                          remainingTime < 60
                            ? styles.timerTimeRed
                            : remainingTime < 300
                              ? styles.timerTimeYellow
                              : styles.timerTimeGreen;
                        return (
                          <div className={styles.timerDisplay}>
                            <Clock className={styles.timerIcon} />
                            <span className={`${styles.timerTime} ${timeColorClass}`}>
                              {formatTimerDisplay(remainingTime)}
                            </span>
                            {tournament.timer_current_level && (
                              <span className={styles.timerLevel}>
                                L{tournament.timer_current_level}
                              </span>
                            )}
                            {currentBlinds && (
                              <span className={styles.timerBlinds}>
                                {currentBlinds.smallBlind}/{currentBlinds.bigBlind}
                              </span>
                            )}
                            <button
                              onClick={() =>
                                handleCardTimerToggle(
                                  tournament.id,
                                  !!tournament.timer_is_paused
                                )
                              }
                              className={`${styles.timerButton} ${
                                isRunning
                                  ? styles.timerButtonPause
                                  : styles.timerButtonPlay
                              }`}
                              title={isRunning ? "Pause timer" : "Resume timer"}
                            >
                              {isRunning ? <Pause size={14} /> : <Play size={14} />}
                            </button>
                          </div>
                        );
                      })()}

                    <span
                      className={`${styles.statusBadge} ${
                        tournament.status === "in_progress"
                          ? styles.statusInProgress
                          : tournament.status === "integrated"
                            ? styles.statusIntegrated
                            : styles.statusFinalized
                      }`}
                    >
                      {tournament.status === "in_progress"
                        ? "In Progress"
                        : tournament.status === "integrated"
                          ? "Integrated"
                          : "Finalized"}
                    </span>

                    {/* Delete Button */}
                    <button
                      onClick={() => {
                        const tournamentName = `${new Date(tournament.tournament_date).toLocaleDateString()} - ${tournament.venue}`;
                        deleteTournament(tournament.id, tournamentName);
                      }}
                      className={styles.deleteButton}
                      title="Delete Tournament"
                    >
                      <X size={14} />
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
            {/* Load More Button */}
            {showLoadMore && (
              <div className={styles.loadMoreContainer}>
                <button onClick={handleLoadMore} className={styles.loadMoreButton}>
                  <Plus size={16} />
                  Load More Tournaments ({tournaments.length - displayCount} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Create Tournament Modal */}
      <CreateTournamentModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onTournamentCreated={handleTournamentCreated}
        leagueGameDefaults={leagueGameDefaults}
      />
    </div>
  );
}
