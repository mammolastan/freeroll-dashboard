"use client";

import React from "react";
import { User, HelpCircle } from "lucide-react";
import styles from "./PlayerActionsModal.module.css";

interface Player {
  id: number;
  player_name: string;
  player_nickname?: string | null;
}

interface QuickHitmanSelectProps {
  players: Player[];
  excludePlayerId: number;
  isSubmitting: boolean;
  onSelect: (hitmanName: string) => void;
}

export function QuickHitmanSelect({
  players,
  excludePlayerId,
  isSubmitting,
  onSelect,
}: QuickHitmanSelectProps) {
  // Filter out the player being knocked out and sort alphabetically
  const availableHitmen = players
    .filter((p) => p.id !== excludePlayerId)
    .sort((a, b) => a.player_name.localeCompare(b.player_name));

  return (
    <div className={styles.hitmanList}>
      {/* Unknown hitman option first */}
      <button
        onClick={() => onSelect("unknown")}
        disabled={isSubmitting}
        className={`${styles.hitmanButton} ${styles.unknown}`}
      >
        <HelpCircle size={18} />
        <span className={styles.hitmanName}>Unknown</span>
      </button>

      {/* Available players */}
      {availableHitmen.map((player) => (
        <button
          key={player.id}
          onClick={() => onSelect(player.player_name)}
          disabled={isSubmitting}
          className={styles.hitmanButton}
        >
          <User size={18} />
          <span>
            <span className={styles.hitmanName}>{player.player_name}</span>
            {player.player_nickname && (
              <span className={styles.hitmanNickname}>
                &quot;{player.player_nickname}&quot;
              </span>
            )}
          </span>
        </button>
      ))}

      {availableHitmen.length === 0 && (
        <div className="text-center py-4 text-gray-500 text-sm">
          No other players remaining
        </div>
      )}
    </div>
  );
}
