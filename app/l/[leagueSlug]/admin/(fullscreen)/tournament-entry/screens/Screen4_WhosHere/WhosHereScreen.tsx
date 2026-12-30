// app/admin/tournament-entry/screens/Screen4_WhosHere/WhosHereScreen.tsx

'use client';

import React, { useMemo, useState } from 'react';
import Image from 'next/image';
import { X } from 'lucide-react';
import styles from './WhosHereScreen.module.css';
import { PlayerActionsModal } from './components/PlayerActionsModal';
import { DisplaySettingsMenu } from './components/DisplaySettingsMenu';
import { DisplaySettings, loadSettings, saveSettings } from './displaySettings';
import MoveKnockoutModal from '../../components/MoveKnockoutModal';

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
  knockedout_at?: string | null;
  photo_url?: string | null;
}

interface WhosHereScreenProps {
  currentDraft: TournamentDraft | null;
  players: Player[];
  onDataChange?: () => void;
  bonusPointsEnabled?: boolean;
  leagueSlug?: string;
}

function getShortName(name: string): string {
  if (name.length > 16) {
    return name.split(' ')[0];
  }
  return name;
}

// Anyone without a check-in time goes last in either direction. Ties go A to Z.
function compareByCheckIn(a: Player, b: Player, reversed: boolean): number {
  const aTime = a.checked_in_at ? Date.parse(a.checked_in_at) : null;
  const bTime = b.checked_in_at ? Date.parse(b.checked_in_at) : null;
  if (aTime === bTime) return a.player_name.localeCompare(b.player_name);
  if (aTime === null) return 1;
  if (bTime === null) return -1;
  return reversed ? bTime - aTime : aTime - bTime;
}

function PlayerPhoto({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <Image
      src={url}
      alt=""
      width={96}
      height={96}
      unoptimized
      className={styles.photo}
      onError={() => setFailed(true)}
    />
  );
}

function getCountCategory(count: number): string {
  if (count <= 20) return 'small';
  if (count <= 35) return 'medium';
  if (count <= 50) return 'large';
  if (count <= 70) return 'xlarge';
  return 'xxlarge';
}

export function WhosHereScreen({
  currentDraft,
  players,
  onDataChange,
  bonusPointsEnabled = false,
  leagueSlug = '',
}: WhosHereScreenProps) {
  const [settings, setSettings] = useState<DisplaySettings>(loadSettings);

  const handleSettingsChange = (next: DisplaySettings) => {
    setSettings(next);
    saveSettings(next);
  };

  // Selected player for actions modal
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);

  // Move knockout modal state
  const [moveKnockoutModal, setMoveKnockoutModal] = useState<{
    playerId: number;
    playerName: string;
  } | null>(null);

  // Toast notification state
  const [toast, setToast] = useState<{
    message: string;
    type: 'success' | 'warning';
  } | null>(null);

  // Split players into still in and KO'd
  const { stillIn, knockedOut } = useMemo(() => {
    const stillIn = players
      .filter(p => p.ko_position === null)
      .sort((a, b) => {
        if (settings.sort === 'checkin') {
          return compareByCheckIn(a, b, settings.sortReversed);
        }
        const order = a.player_name.localeCompare(b.player_name);
        return settings.sortReversed ? -order : order;
      });

    const knockedOut = players
      .filter(p => p.ko_position !== null)
      .sort((a, b) => (b.ko_position ?? 0) - (a.ko_position ?? 0));

    return { stillIn, knockedOut };
  }, [players, settings.sort, settings.sortReversed]);

  // Handle showing toast
  const showToast = (message: string, type: 'success' | 'warning') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  // Handle move knockout
  const handleMoveKnockout = async (
    playerId: number,
    afterPlayerId: number | null,
  ) => {
    if (!currentDraft) return;

    try {
      const response = await fetch(
        `/api/tournament-drafts/${currentDraft.id}/players/${playerId}/move-knockout`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Screen': 'WhosHere',
          },
          body: JSON.stringify({ afterPlayerId }),
        }
      );

      if (!response.ok) {
        throw new Error('Failed to move knockout');
      }

      setMoveKnockoutModal(null);
      showToast('Knockout position updated', 'success');
      onDataChange?.();
    } catch (error) {
      console.error('Error moving knockout:', error);
      showToast('Error moving knockout', 'warning');
    }
  };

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

  // The bigger cards have room for the full name
  const showFullName = settings.size === 'large' || settings.size === 'xlarge';

  const renderPlayerDetails = (player: Player) => (
    <>
      {settings.showPhotos && player.photo_url?.trim() && (
        <PlayerPhoto key={player.photo_url} url={player.photo_url} />
      )}
      <span className={styles.names}>
        <span className={styles.realName}>
          {showFullName ? player.player_name : getShortName(player.player_name)}
        </span>
        {player.player_nickname && (
          <span className={styles.nickname}>{player.player_nickname}</span>
        )}
      </span>
    </>
  );

  return (
    <div className={styles.container}>
      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-4 right-4 z-50 max-w-md animate-slide-in">
          <div
            className={`p-4 rounded-lg shadow-lg border ${
              toast.type === 'success'
                ? 'bg-green-900/90 border-green-500'
                : 'bg-yellow-900/90 border-yellow-500'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <p
                className={`text-sm font-medium ${
                  toast.type === 'success'
                    ? 'text-green-200'
                    : 'text-yellow-200'
                }`}
              >
                {toast.message}
              </p>
              <button
                onClick={() => setToast(null)}
                className="text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className={styles.header}>
        <div className={styles.badgeIn}>
          {stillIn.length} in
        </div>
        <div className={styles.badgeOut}>
          {knockedOut.length} KO&apos;d
        </div>
        <DisplaySettingsMenu settings={settings} onChange={handleSettingsChange} />
      </div>

      <div className={styles.gridWrapper}>
        <div
          className={styles.grid}
          data-size={settings.size}
          data-count={settings.size === 'auto' ? countCategory : undefined}
          data-photos={settings.showPhotos}
        >
          {/* Still in players first */}
          {stillIn.map((player) => (
            <button
              key={player.id}
              className={`${styles.playerCard} ${styles.interactive}`}
              title={player.player_name}
              onClick={() => setSelectedPlayer(player)}
            >
              {renderPlayerDetails(player)}
            </button>
          ))}
          {/* KO'd players second */}
          {knockedOut.map((player) => {
            const dynamicPlacement = player.ko_position
              ? players.length - player.ko_position + 1
              : null;
            return (
              <button
                key={player.id}
                className={`${styles.playerCard} ${styles.knockedOut} ${styles.interactive}`}
                title={`${player.player_name} (KO'd)`}
                onClick={() => setSelectedPlayer(player)}
              >
                {dynamicPlacement && (
                  <span className={styles.placementBadge}>{dynamicPlacement}</span>
                )}
                {renderPlayerDetails(player)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Player Actions Modal */}
      {selectedPlayer && (
        <PlayerActionsModal
          player={selectedPlayer}
          allPlayers={players}
          draftId={currentDraft.id}
          totalPlayers={players.length}
          bonusPointsEnabled={bonusPointsEnabled}
          leagueSlug={leagueSlug}
          onClose={() => setSelectedPlayer(null)}
          onDataChange={() => onDataChange?.()}
          onOpenMoveKnockoutModal={(playerId, playerName) => {
            setMoveKnockoutModal({ playerId, playerName });
          }}
          onShowToast={showToast}
        />
      )}

      {/* Move Knockout Modal */}
      {moveKnockoutModal && (
        <MoveKnockoutModal
          playerId={moveKnockoutModal.playerId}
          playerName={moveKnockoutModal.playerName}
          knockedOutPlayers={players.filter(p => p.knockedout_at)}
          totalPlayers={players.length}
          onMove={handleMoveKnockout}
          onClose={() => setMoveKnockoutModal(null)}
        />
      )}
    </div>
  );
}
