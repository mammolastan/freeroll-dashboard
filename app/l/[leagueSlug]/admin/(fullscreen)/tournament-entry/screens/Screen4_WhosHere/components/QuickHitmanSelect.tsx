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
  hideUnknown?: boolean;
}

export function QuickHitmanSelect({
  players,
  excludePlayerId,
  isSubmitting,
  onSelect,
  hideUnknown = false,
}: QuickHitmanSelectProps) {
  // Filter out the player being knocked out and sort alphabetically
  const availableHitmen = players
    .filter((p) => p.id !== excludePlayerId)
    .sort((a, b) => a.player_name.localeCompare(b.player_name));

  // Split players into two halves for flowing around the center button
  const midpoint = Math.ceil(availableHitmen.length / 2);
  const topHalf = availableHitmen.slice(0, midpoint);
  const bottomHalf = availableHitmen.slice(midpoint);

  const renderPlayerButton = (player: Player) => (
    <button
      key={player.id}
      onClick={() => onSelect(player.player_name)}
      disabled={isSubmitting}
      className={styles.hitmanButtonCompact}
    >
      <span className={styles.hitmanName}>{player.player_name}</span>
      {player.player_nickname && (
        <span className={styles.hitmanNickname}>
          &quot;{player.player_nickname}&quot;
        </span>
      )}
    </button>
  );

  // When hideUnknown is true, show all players in a single grid (no split)
  if (hideUnknown) {
    return (
      <div className={styles.hitmanFlowLayout}>
        {availableHitmen.length > 0 ? (
          <div className={styles.hitmanFlowGrid}>
            {availableHitmen.map(renderPlayerButton)}
          </div>
        ) : (
          <div className="text-center py-4 text-gray-500 text-sm">
            No other players remaining
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={styles.hitmanFlowLayout}>
      {/* Top half of players */}
      {topHalf.length > 0 && (
        <div className={styles.hitmanFlowGrid}>
          {topHalf.map(renderPlayerButton)}
        </div>
      )}

      {/* Centered Unknown button */}
      <button
        onClick={() => onSelect("unknown")}
        disabled={isSubmitting}
        className={styles.unknownButtonCenter}
      >
        <HelpCircle size={22} />
        <span>Unknown</span>
      </button>

      {/* Bottom half of players */}
      {bottomHalf.length > 0 && (
        <div className={styles.hitmanFlowGrid}>
          {bottomHalf.map(renderPlayerButton)}
        </div>
      )}

      {availableHitmen.length === 0 && (
        <div className="text-center py-4 text-gray-500 text-sm">
          No other players remaining
        </div>
      )}
    </div>
  );
}
