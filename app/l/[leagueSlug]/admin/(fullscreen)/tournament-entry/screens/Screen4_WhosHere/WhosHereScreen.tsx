// app/admin/tournament-entry/screens/Screen4_WhosHere/WhosHereScreen.tsx

'use client';

import React, { useMemo } from 'react';
import styles from './WhosHereScreen.module.css';

interface TournamentDraft {
  id: number;
  tournament_date: string;
  director_name: string;
  title?: string | null;
  venue: string | null;
  venue_id: number | null;
  start_points: number;
  status: 'in_progress' | 'finalized' | 'integrated';
  created_at: string;
  updated_at: string;
  player_count: number;
  blind_schedule?: string;
}

interface Player {
  id: number;
  player_name: string;
  player_uid: string | null;
  is_new_player: boolean;
  hitman_name: string | null;
  ko_position: number | null;
  placement: number | null;
  added_by?: 'admin' | 'self_checkin';
  checked_in_at?: string;
  player_nickname?: string | null;
}

interface WhosHereScreenProps {
  currentDraft: TournamentDraft | null;
  players: Player[];
}

function getShortName(name: string): string {
  if (name.length > 16) {
    return name.split(' ')[0];
  }
  return name;
}

function getCountCategory(count: number): string {
  if (count <= 20) return 'small';
  if (count <= 35) return 'medium';
  if (count <= 50) return 'large';
  if (count <= 70) return 'xlarge';
  return 'xxlarge';
}

export function WhosHereScreen({ currentDraft, players }: WhosHereScreenProps) {
  // Split players into still in and KO'd
  const { stillIn, knockedOut } = useMemo(() => {
    const stillIn = players
      .filter(p => p.ko_position === null)
      .sort((a, b) => a.player_name.localeCompare(b.player_name));

    const knockedOut = players
      .filter(p => p.ko_position !== null)
      .sort((a, b) => (b.ko_position ?? 0) - (a.ko_position ?? 0));

    return { stillIn, knockedOut };
  }, [players]);

  if (!currentDraft) {
    return (
      <div className={styles.emptyState}>
        <div className={styles.emptyStateContent}>
          <h1 className={styles.emptyStateTitle}>No Active Tournament</h1>
          <p className={styles.emptyStateText}>
            Please create or select a tournament on Screen 1 (Full Admin)
          </p>
          <div className={styles.emptyStateHint}>
            Press 1 to go to Full Admin
          </div>
        </div>
      </div>
    );
  }

  const totalCount = stillIn.length + knockedOut.length;
  const countCategory = getCountCategory(totalCount);

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div className={styles.badgeIn}>
          {stillIn.length} in
        </div>
        <div className={styles.badgeOut}>
          {knockedOut.length} KO'd
        </div>
      </div>

      <div className={styles.gridWrapper}>
        <div className={styles.grid} data-count={countCategory}>
          {/* Still in players first */}
          {stillIn.map((player) => (
            <div
              key={player.id}
              className={styles.playerCard}
              title={player.player_name}
            >
              <span className={styles.realName}>{getShortName(player.player_name)}</span>
              {player.player_nickname && (
                <span className={styles.nickname}>{player.player_nickname}</span>
              )}
            </div>
          ))}
          {/* KO'd players second */}
          {knockedOut.map((player) => (
            <div
              key={player.id}
              className={`${styles.playerCard} ${styles.knockedOut}`}
              title={`${player.player_name} (KO'd)`}
            >
              <span className={styles.realName}>{getShortName(player.player_name)}</span>
              {player.player_nickname && (
                <span className={styles.nickname}>{player.player_nickname}</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
