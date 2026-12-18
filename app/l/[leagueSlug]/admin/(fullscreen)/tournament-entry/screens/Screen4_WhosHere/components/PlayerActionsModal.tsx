"use client";

import React, { useState, useEffect } from "react";
import {
  X,
  Undo2,
  ArrowRightLeft,
  Zap,
  Trash2,
  ArrowLeft,
  Check,
  Loader2,
  User,
  ChevronDown,
  HelpCircle,
} from "lucide-react";
import styles from "./PlayerActionsModal.module.css";
import { QuickHitmanSelect } from "./QuickHitmanSelect";
import { TriggerSwipeRow } from "./TriggerSwipeRow";
import { toOrdinal } from "@/lib/formatUtils";

interface Player {
  id: number;
  player_name: string;
  player_uid: string | null;
  player_nickname?: string | null;
  ko_position: number | null;
  hitman_name: string | null;
  knockedout_at?: string | null;
}

interface TriggerType {
  id: number;
  name: string;
  points: number;
  description: string | null;
  icon: string | null;
  isActive: boolean;
}

interface TriggerAssignment {
  id: number;
  draftPlayerId: number;
  triggerTypeId: number;
  quantity: number;
  triggerType: {
    id: number;
    name: string;
    points: number;
    icon: string | null;
  };
  totalPoints: number;
}

interface PlayerActionsModalProps {
  player: Player;
  allPlayers: Player[];
  draftId: number;
  totalPlayers: number;
  bonusPointsEnabled: boolean;
  leagueSlug: string;
  onClose: () => void;
  onDataChange: () => void;
  onOpenMoveKnockoutModal: (playerId: number, playerName: string) => void;
  onShowToast: (message: string, type: "success" | "warning") => void;
}

type SubView = "main" | "hitman" | "changeHitman" | "triggers";

export function PlayerActionsModal({
  player,
  allPlayers,
  draftId,
  totalPlayers,
  bonusPointsEnabled,
  leagueSlug,
  onClose,
  onDataChange,
  onOpenMoveKnockoutModal,
  onShowToast,
}: PlayerActionsModalProps) {
  const isKnockedOut = player.ko_position !== null;
  // For still-in players, start directly on hitman selection; for KO'd players, show main menu
  const [subView, setSubView] = useState<SubView>(isKnockedOut ? "main" : "hitman");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [showSecondaryActions, setShowSecondaryActions] = useState(false);

  // Trigger state
  const [triggerTypes, setTriggerTypes] = useState<TriggerType[]>([]);
  const [assignments, setAssignments] = useState<TriggerAssignment[]>([]);
  const [triggersLoading, setTriggersLoading] = useState(false);
  const [savingTriggerId, setSavingTriggerId] = useState<number | null>(null);

  const displayName = player.player_nickname || player.player_name;
  const stillInPlayers = allPlayers.filter((p) => p.ko_position === null);

  // Calculate placement for KO'd players
  const calculatePlacement = (koPosition: number) => {
    return totalPlayers - koPosition + 1;
  };

  // Fetch trigger data when triggers sub-view opens
  useEffect(() => {
    if (subView === "triggers" && bonusPointsEnabled) {
      fetchTriggerData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subView, bonusPointsEnabled]);

  const fetchTriggerData = async () => {
    setTriggersLoading(true);
    try {
      const [typesRes, assignmentsRes] = await Promise.all([
        fetch(`/api/${leagueSlug}/admin/bonus-triggers`),
        fetch(`/api/tournament-drafts/${draftId}/triggers`),
      ]);

      if (typesRes.ok) {
        const typesData = await typesRes.json();
        setTriggerTypes(typesData.triggers || []);
      }

      if (assignmentsRes.ok) {
        const assignmentsData = await assignmentsRes.json();
        // Filter assignments for this player
        const playerAssignments = (assignmentsData.assignments || []).filter(
          (a: TriggerAssignment) => a.draftPlayerId === player.id
        );
        setAssignments(playerAssignments);
      }
    } catch (error) {
      console.error("Error fetching trigger data:", error);
      onShowToast("Failed to load triggers", "warning");
    } finally {
      setTriggersLoading(false);
    }
  };

  // Get quantity for a trigger type
  const getQuantity = (triggerTypeId: number): number => {
    const assignment = assignments.find((a) => a.triggerTypeId === triggerTypeId);
    return assignment?.quantity || 0;
  };

  // Get assignment ID for a trigger type
  const getAssignmentId = (triggerTypeId: number): number | null => {
    const assignment = assignments.find((a) => a.triggerTypeId === triggerTypeId);
    return assignment?.id || null;
  };

  // Handle trigger quantity change
  const handleTriggerChange = async (triggerTypeId: number, newQuantity: number) => {
    const assignmentId = getAssignmentId(triggerTypeId);
    setSavingTriggerId(triggerTypeId);

    try {
      if (assignmentId) {
        // Update existing assignment
        const res = await fetch(
          `/api/tournament-drafts/${draftId}/triggers/${assignmentId}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ quantity: newQuantity }),
          }
        );

        if (!res.ok) throw new Error("Failed to update trigger");

        const data = await res.json();
        if (data.deleted) {
          setAssignments((prev) => prev.filter((a) => a.id !== assignmentId));
        } else {
          setAssignments((prev) =>
            prev.map((a) => (a.id === assignmentId ? data.assignment : a))
          );
        }
      } else if (newQuantity > 0) {
        // Create new assignment
        const res = await fetch(`/api/tournament-drafts/${draftId}/triggers`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            draftPlayerId: player.id,
            triggerTypeId,
            quantity: newQuantity,
          }),
        });

        if (!res.ok) throw new Error("Failed to create trigger");

        const data = await res.json();
        setAssignments((prev) => [...prev, data.assignment]);
      }
    } catch (error) {
      console.error("Error updating trigger:", error);
      onShowToast("Failed to update trigger", "warning");
    } finally {
      setSavingTriggerId(null);
    }
  };

  // Handle knockout
  const handleKnockout = async (hitmanName: string) => {
    setIsSubmitting(true);
    try {
      const maxKoPosition = Math.max(0, ...allPlayers.map((p) => p.ko_position || 0));
      const nextKoPosition = maxKoPosition + 1;

      const response = await fetch(
        `/api/tournament-drafts/${draftId}/players/${player.id}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "X-Admin-Screen": "WhosHere",
          },
          body: JSON.stringify({
            player_name: player.player_name,
            hitman_name: hitmanName || "unknown",
            ko_position: nextKoPosition,
          }),
        }
      );

      if (response.ok) {
        const data = await response.json();
        const koNum = data.ko_position || nextKoPosition;
        onShowToast(`${displayName} knocked out (KO #${koNum})`, "success");
        onDataChange();
        onClose();
      } else {
        const errorData = await response.json();
        onShowToast(errorData.error || "Failed to record knockout", "warning");
      }
    } catch (error) {
      console.error("Error recording knockout:", error);
      onShowToast("Error recording knockout", "warning");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle change hitman (for already KO'd players)
  const handleChangeHitman = async (hitmanName: string) => {
    setIsSubmitting(true);
    try {
      const response = await fetch(
        `/api/tournament-drafts/${draftId}/players/${player.id}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "X-Admin-Screen": "WhosHere",
          },
          body: JSON.stringify({
            player_name: player.player_name,
            hitman_name: hitmanName || "unknown",
            ko_position: player.ko_position,
          }),
        }
      );

      if (response.ok) {
        onShowToast(`Hitman updated to ${hitmanName || "unknown"}`, "success");
        onDataChange();
        onClose();
      } else {
        const errorData = await response.json();
        onShowToast(errorData.error || "Failed to update hitman", "warning");
      }
    } catch (error) {
      console.error("Error updating hitman:", error);
      onShowToast("Error updating hitman", "warning");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle undo knockout
  const handleUndoKnockout = async () => {
    setIsSubmitting(true);
    try {
      const response = await fetch(
        `/api/tournament-drafts/${draftId}/players/${player.id}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "X-Admin-Screen": "WhosHere",
          },
          body: JSON.stringify({
            player_name: player.player_name,
            hitman_name: null,
            ko_position: null,
          }),
        }
      );

      if (response.ok) {
        onShowToast(`${displayName} is back in`, "success");
        onDataChange();
        onClose();
      } else {
        const errorData = await response.json();
        onShowToast(errorData.error || "Failed to undo knockout", "warning");
      }
    } catch (error) {
      console.error("Error undoing knockout:", error);
      onShowToast("Error undoing knockout", "warning");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle remove from tournament
  const handleRemove = async () => {
    setIsSubmitting(true);
    try {
      const response = await fetch(
        `/api/tournament-drafts/${draftId}/players/${player.id}`,
        {
          method: "DELETE",
          headers: {
            "X-Admin-Screen": "WhosHere",
          },
        }
      );

      if (response.ok) {
        onShowToast(`${displayName} removed from tournament`, "success");
        onDataChange();
        onClose();
      } else {
        const errorData = await response.json();
        onShowToast(errorData.error || "Failed to remove player", "warning");
      }
    } catch (error) {
      console.error("Error removing player:", error);
      onShowToast("Error removing player", "warning");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Calculate total trigger points
  const totalTriggerPoints = assignments.reduce((sum, a) => sum + a.totalPoints, 0);

  // Handle overlay click
  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  // Render main view (now only shown for knocked-out players)
  const renderMainView = () => (
    <div className={styles.actionList}>
      {/* Undo Knockout */}
      <button
        onClick={handleUndoKnockout}
        disabled={isSubmitting}
        className={`${styles.actionButton} ${styles.warning}`}
      >
        {isSubmitting ? (
          <Loader2 className={`${styles.actionIcon} animate-spin`} />
        ) : (
          <Undo2 className={styles.actionIcon} />
        )}
        <span className={styles.actionText}>Undo Knockout</span>
      </button>

      {/* Move KO Position */}
      <button
        onClick={() => {
          onOpenMoveKnockoutModal(player.id, displayName);
          onClose();
        }}
        disabled={isSubmitting}
        className={styles.actionButton}
      >
        <ArrowRightLeft className={styles.actionIcon} />
        <span className={styles.actionText}>Move KO Position</span>
      </button>

      {/* Change Hitman */}
      <button
        onClick={() => setSubView("changeHitman")}
        disabled={isSubmitting}
        className={styles.actionButton}
      >
        <User className={styles.actionIcon} />
        <span className={styles.actionText}>
          Hitman: {player.hitman_name || "unknown"}
        </span>
      </button>

      {/* Assign Bonus Triggers (if enabled) */}
      {bonusPointsEnabled && (
        <button
          onClick={() => setSubView("triggers")}
          disabled={isSubmitting}
          className={styles.actionButton}
        >
          <Zap className={styles.actionIcon} />
          <span className={styles.actionText}>Assign Bonus</span>
        </button>
      )}

      {/* Remove from Tournament */}
      {!confirmingRemove ? (
        <button
          onClick={() => setConfirmingRemove(true)}
          disabled={isSubmitting}
          className={`${styles.actionButton} ${styles.muted}`}
        >
          <Trash2 className={styles.actionIcon} />
          <span className={styles.actionText}>Remove from Tournament</span>
        </button>
      ) : (
        <div className={`${styles.actionButton} ${styles.danger}`}>
          <span className={styles.confirmText}>Confirm remove?</span>
          <button
            onClick={handleRemove}
            disabled={isSubmitting}
            className={`${styles.confirmButton} ${styles.confirmYes}`}
          >
            {isSubmitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
          </button>
          <button
            onClick={() => setConfirmingRemove(false)}
            disabled={isSubmitting}
            className={`${styles.confirmButton} ${styles.confirmNo}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );

  // Render hitman selection sub-view (for new knockout)
  const renderHitmanView = () => (
    <>
      {/* Header with X buttons on both sides and centered player name */}
      <div className={styles.headerCentered}>
        <button onClick={onClose} className={styles.closeButton}>
          <X size={20} />
        </button>
        <div className={styles.headerContentCentered}>
          <span className={styles.playerName}>{player.player_name}</span>
          {player.player_nickname && (
            <span className={styles.playerNickname}>
              &quot;{player.player_nickname}&quot;
            </span>
          )}
        </div>
        <button onClick={onClose} className={styles.closeButton}>
          <X size={20} />
        </button>
      </div>

      {/* Hitman title - smaller */}
      <div className={styles.subViewHeaderInline}>
        <span className={styles.subViewTitleSmall}>TAP HITMAN</span>
      </div>

      {/* Hitman selection content */}
      <div className={styles.content}>
        <QuickHitmanSelect
          players={stillInPlayers}
          excludePlayerId={player.id}
          isSubmitting={isSubmitting}
          onSelect={handleKnockout}
          hideUnknown={true}
        />
      </div>

      {/* Footer: Unknown button (left 3/4) and More actions (right 1/4) */}
      <div className={styles.footerSplit}>
        {/* Unknown button - left 3/4 */}
        <button
          onClick={() => handleKnockout("unknown")}
          disabled={isSubmitting}
          className={styles.unknownButtonFooter}
        >
          <HelpCircle size={18} />
          <span>Unknown</span>
        </button>

        {/* More actions - right 1/4 */}
        <div className={styles.moreActionsColumn}>
          {!showSecondaryActions ? (
            <button
              onClick={() => setShowSecondaryActions(true)}
              className={styles.moreActionsButtonCompact}
            >
              <ChevronDown size={14} />
              <span>More</span>
            </button>
          ) : (
            <div className={styles.secondaryActionsColumn}>
              {/* Bonus Triggers */}
              {bonusPointsEnabled && (
                <button
                  onClick={() => setSubView("triggers")}
                  disabled={isSubmitting}
                  className={styles.secondaryActionButtonSmall}
                >
                  <Zap size={14} />
                </button>
              )}
              {/* Remove from Tournament */}
              {!confirmingRemove ? (
                <button
                  onClick={() => setConfirmingRemove(true)}
                  disabled={isSubmitting}
                  className={`${styles.secondaryActionButtonSmall} ${styles.removeButton}`}
                >
                  <Trash2 size={14} />
                </button>
              ) : (
                <div className={styles.confirmRemoveColumn}>
                  <button
                    onClick={handleRemove}
                    disabled={isSubmitting}
                    className={`${styles.confirmButtonSmall} ${styles.confirmYes}`}
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Check className="w-3 h-3" />
                    )}
                  </button>
                  <button
                    onClick={() => setConfirmingRemove(false)}
                    disabled={isSubmitting}
                    className={`${styles.confirmButtonSmall} ${styles.confirmNo}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );

  // Render change hitman sub-view (for already KO'd players)
  const renderChangeHitmanView = () => (
    <>
      <div className={styles.subViewHeader}>
        <button onClick={() => setSubView("main")} className={styles.backButton}>
          <ArrowLeft size={18} />
        </button>
        <span className={styles.subViewTitle}>Change Hitman</span>
      </div>
      <div className={styles.content}>
        <QuickHitmanSelect
          players={allPlayers}
          excludePlayerId={player.id}
          isSubmitting={isSubmitting}
          onSelect={handleChangeHitman}
        />
      </div>
    </>
  );

  // Render triggers sub-view
  const renderTriggersView = () => (
    <>
      <div className={styles.subViewHeader}>
        <button
          onClick={() => setSubView(isKnockedOut ? "main" : "hitman")}
          className={styles.backButton}
        >
          <ArrowLeft size={18} />
        </button>
        <span className={styles.subViewTitle}>Assign Bonus</span>
      </div>
      <div className={styles.content}>
        {triggersLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
          </div>
        ) : triggerTypes.length === 0 ? (
          <div className="text-center py-8 text-gray-500">
            <Zap className="h-8 w-8 mx-auto mb-2 opacity-50" />
            <p>No bonus triggers defined</p>
          </div>
        ) : (
          <div className={styles.triggersList}>
            {triggerTypes.map((trigger) => (
              <TriggerSwipeRow
                key={trigger.id}
                trigger={trigger}
                quantity={getQuantity(trigger.id)}
                isSaving={savingTriggerId === trigger.id}
                onQuantityChange={(newQty) => handleTriggerChange(trigger.id, newQty)}
              />
            ))}
            {totalTriggerPoints > 0 && (
              <div className={styles.triggerTotal}>
                <span className={styles.triggerTotalLabel}>Total Bonus:</span>
                <span className={styles.triggerTotalPoints}>
                  +{totalTriggerPoints} pts
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className={styles.overlay} onClick={handleOverlayClick}>
      <div className={`${styles.modal} ${isKnockedOut ? styles.modalKnockedOut : ''}`} onClick={(e) => e.stopPropagation()}>
        {subView === "main" && (
          <>
            {/* Header */}
            <div className={styles.header}>
              <div className={styles.headerContent}>
                <span className={styles.playerName}>{player.player_name}</span>
                {player.player_nickname && (
                  <span className={styles.playerNickname}>
                    &quot;{player.player_nickname}&quot;
                  </span>
                )}
              </div>
              <button onClick={onClose} className={styles.closeButton}>
                <X size={20} />
              </button>
            </div>

            {/* Status bar - only show for KO'd players */}
            {isKnockedOut && (
              <div className={styles.statusBar}>
                <span className={styles.statusText}>
                  KO #{player.ko_position} | {toOrdinal(calculatePlacement(player.ko_position!))} place
                </span>
              </div>
            )}

            {/* Content */}
            <div className={styles.content}>{renderMainView()}</div>
          </>
        )}

        {subView === "hitman" && renderHitmanView()}
        {subView === "changeHitman" && renderChangeHitmanView()}
        {subView === "triggers" && renderTriggersView()}
      </div>
    </div>
  );
}
