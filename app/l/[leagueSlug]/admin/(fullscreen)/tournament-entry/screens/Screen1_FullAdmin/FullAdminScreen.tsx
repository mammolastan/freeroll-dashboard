// app/admin/tournament-entry/screens/Screen1_FullAdmin/FullAdminScreen.tsx
// Entry view only 

"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { useSession } from "next-auth/react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import {
  Trophy,
  ArrowLeft,
  Check,
  X,
  ChevronDown,
  Download,
  QrCode,
  History,
} from "lucide-react";
import { formatGameDate, formatTime } from "@/lib/utils";
import { groupPeriodsByType } from "@/lib/period-types";
import { QRCodeModal } from "../../QRCodeModal";
import { GameTimer } from "@/components/Timer/GameTimer";
import { socket } from "@/lib/socketClient";
import { PlayerSearchDropdown } from "@/components/PlayerSearchDropdown";
import { PlayerRow } from "../../components/PlayerRow";
import { TournamentValidationStatus } from "../../components/TournamentValidationStatus";
import {
  validateTournamentForIntegration,
  exportTournamentAsText,
} from "@/lib/tournamentValidation";
import { BlindLevel } from "@/lib/blindLevels";
import { getBlindScheduleDisplayName } from "@/lib/blind-schedule-label";
import { ScreenNumber } from "../../hooks/useScreenRouter";
import { BlindScheduleEditModal } from "./BlindScheduleEditModal";
import { useTDActionHistory } from "@/hooks/useTDActionHistory";
import { ActionHistoryDrawer } from "@/components/td/ActionHistoryDrawer";
import MoveKnockoutModal from "../../components/MoveKnockoutModal";
import { TriggerAssignmentModal } from "../../components/TriggerAssignmentModal";
import { useOptimisticUpdates } from "./hooks/useOptimisticUpdates";
import { useSortedPlayerList } from "./hooks/useSortedPlayerList";
import { usePeriodManager } from "./hooks/usePeriodManager";
import { useHitmanManager } from "./hooks/useHitmanManager";
import { useTriggerAssignments } from "../../hooks/useTriggerAssignments";
import { calculateKoPositions } from "../../utils/koPositionUtils";
import type { TournamentDraft, Player, LeagueAdmin, LeagueSchedule, PlayerSearchResult } from "../../types";

interface FullAdminScreenProps {
  currentDraft: TournamentDraft;
  players: Player[];
  onDraftChange: (draft: TournamentDraft | null) => void;
  onBackToSelection: () => void;
  onDataChange: () => void;
  currentScreen: ScreenNumber;
  onScreenChange: (screen: ScreenNumber) => void;
  pendingClaimsCount?: number;
  onOpenClaimsDrawer?: () => void;
}

export function FullAdminScreen({
  currentDraft: currentDraftProp,
  players,
  onDraftChange,
  onBackToSelection,
  onDataChange,
  currentScreen,
  onScreenChange,
  pendingClaimsCount: pendingClaimsCountProp = 0,
  onOpenClaimsDrawer,
}: FullAdminScreenProps) {
  const { data: session } = useSession();
  const leagueId = session?.user?.leagueId ?? 1;

  // Tournament management (currentDraft is always defined for this component)
  const [currentDraft, setCurrentDraft] = useState<TournamentDraft>(currentDraftProp);
  const [showIntegrationPreview, setShowIntegrationPreview] = useState(false);
  const [isReverting, setIsReverting] = useState(false);

  // Calculate players remaining from the shared players prop
  const playersRemaining = players.filter(p => p.ko_position === null).length;

  // Action History state
  const [showActionHistory, setShowActionHistory] = useState(false);

  // Refs for functions that are defined later but needed in early hooks
  const clearHitmanSearchValuesRef = useRef<() => void>(() => {});

  // Derive game_uid: use actual game_uid if set, otherwise use draft-{id} pattern
  const actionLogGameUid =
    currentDraft?.game_uid ||
    (currentDraft ? `draft-${currentDraft.id}` : null);
  const {
    actions: actionHistory,
    canUndo,
    triggerUndo,
    isUndoing,
  } = useTDActionHistory(actionLogGameUid, {
    onUndoSuccess: (description) => {
      setToast({ message: description, type: "success" });
      clearHitmanSearchValuesRef.current();
      clearOptimisticUpdates();
      onDataChange();
    },
    onUndoError: (reason) => {
      setToast({ message: `Undo failed: ${reason}`, type: "warning" });
    },
  });

  // League game defaults
  const [leagueGameDefaults, setLeagueGameDefaults] = useState({
    allowChat: true,
    allowSelfCheckIn: true,
  });

  // Bonus triggers feature flag
  const [bonusPointsEnabled, setBonusPointsEnabled] = useState(false);

  // League admins for TD dropdown
  const [leagueAdmins, setLeagueAdmins] = useState<LeagueAdmin[]>([]);
  const [loadingAdmins, setLoadingAdmins] = useState(false);
  const [showEntryTDDropdown, setShowEntryTDDropdown] = useState(false);

  // Player management
  const [newPlayerName, setNewPlayerName] = useState("");
  const [playerSearchResults, setPlayerSearchResults] = useState<PlayerSearchResult[]>([]);
  const [showPlayerDropdown, setShowPlayerDropdown] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [isIntegrating, setIsIntegrating] = useState(false);

  // Optimistic updates for immediate visual feedback
  const { displayPlayers, setOptimisticUpdate, clearOptimisticUpdates } =
    useOptimisticUpdates({ players });

  // Blind schedule edit modal
  const [showBlindEditModal, setShowBlindEditModal] = useState(false);
  const [currentTimerLevel, setCurrentTimerLevel] = useState(1);

  // League blind schedules from API
  const [leagueSchedules, setLeagueSchedules] = useState<LeagueSchedule[]>([]);

  // Refs
  const globalUpdateTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const pendingUpdatesRef = useRef<{ [key: number]: Partial<Player> }>({});
  const hasPendingChanges = Object.keys(pendingUpdatesRef.current).length > 0;

  const loadPlayersRef = useRef<(id: number) => Promise<void>>(async () => {});
  const onDataChangeRef = useRef<() => void>(() => {});

  // Move knockout modal state
  const [moveKnockoutModal, setMoveKnockoutModal] = useState<{
    playerId: number;
    playerName: string;
  } | null>(null);

  // Trigger assignment modal state
  const [triggerAssignmentModal, setTriggerAssignmentModal] = useState<{
    playerId: number;
    playerName: string;
    playerNickname?: string | null;
  } | null>(null);

  // Trigger assignments hook
  const {
    assignments: triggerAssignments,
    refetch: refetchTriggerAssignments,
    getPlayerAssignments,
  } = useTriggerAssignments(currentDraft?.id ?? null);

  // Toast notification state
  const [toast, setToast] = useState<{
    message: string;
    type: "info" | "success" | "warning";
    undoAction?: () => void;
  } | null>(null);

  // Players whose arrival status is being saved
  const [savingArrivalIds, setSavingArrivalIds] = useState<number[]>([]);

  // Calculate ko_positions based on knockedout_at timestamps
  const koPositionsMap = useMemo(
    () => calculateKoPositions(displayPlayers),
    [displayPlayers],
  );

  // Sorted player list hook
  const { sortBy, sortOrder, sortedPlayers, handleSort, resetToDefaultSort } =
    useSortedPlayerList({ players: displayPlayers, koPositionsMap });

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
            });
          }
          setBonusPointsEnabled(data.bonusPointsEnabled ?? false);
        }
      } catch (err) {
        console.error("Failed to fetch league config:", err);
      }
    }
    fetchLeagueConfig();
  }, []);

  // Sync currentDraft with parent prop
  useEffect(() => {
    if (currentDraftProp?.id !== currentDraft?.id) {
      setCurrentDraft(currentDraftProp);
    }
  }, [currentDraftProp, currentDraft]);

  // Wrapper to update local state and notify parent
  const updateCurrentDraft = useCallback(
    (draft: TournamentDraft | null) => {
      if (draft) {
        setCurrentDraft(draft);
      }
      onDraftChange(draft);
    },
    [onDraftChange],
  );

  // Competition periods manager
  const periodManager = usePeriodManager({
    leagueId,
    currentDraftId: currentDraft?.id ?? null,
    currentDraftPeriodIds: currentDraft?.period_ids ?? null,
    currentView: "entry",
    showCreateModal: false,
    tournamentDate: currentDraft?.tournament_date ?? "",
    onNewTournamentPeriodIdsChange: useCallback(() => {}, []),
    onDraftUpdated: useCallback(
      (draft: unknown) => {
        updateCurrentDraft(draft as TournamentDraft);
      },
      [updateCurrentDraft],
    ),
  });

  const {
    availablePeriods,
    periodsLoading,
    editingPeriods,
    setEditingPeriods,
    draftPeriodIds,
    setDraftPeriodIds,
    savingPeriods,
    savePeriods,
  } = periodManager;

  // Socket.IO connection for real-time updates
  useEffect(() => {
    if (currentDraft) {
      socket.emit("joinRoom", currentDraft.id.toString());
      socket.emit("timer:requestSync", { tournamentId: currentDraft.id });
    }

    const handleTimerUpdate = (state: {
      tournamentId: number;
      currentLevel: number;
    }) => {
      if (currentDraft && state.tournamentId === currentDraft.id) {
        setCurrentTimerLevel(state.currentLevel);
      }
    };
    const handleTimerSync = (state: {
      tournamentId: number;
      currentLevel: number;
    }) => {
      if (currentDraft && state.tournamentId === currentDraft.id) {
        setCurrentTimerLevel(state.currentLevel);
      }
    };

    socket.on("timer:update", handleTimerUpdate);
    socket.on("timer:sync", handleTimerSync);

    return () => {
      if (currentDraft) {
        socket.off("updatePlayers");
        socket.off("tournament:updated");
      }
      socket.off("timer:update", handleTimerUpdate);
      socket.off("timer:sync", handleTimerSync);
    };
  }, [currentDraft]);

  const loadBlindSchedules = useCallback(() => {
    fetch("/api/blind-schedules")
      .then((r) => r.json())
      .then((data: unknown) => {
        if (Array.isArray(data)) {
          setLeagueSchedules(data as LeagueSchedule[]);
        } else {
          console.error("Failed to fetch blind schedules:", data);
          setLeagueSchedules([]);
        }
      })
      .catch((err) => {
        console.error("Failed to fetch blind schedules:", err);
        setLeagueSchedules([]);
      });
  }, []);

  useEffect(() => {
    loadBlindSchedules();
  }, [loadBlindSchedules]);

  // Check-in state
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());
  const [checkInUrl, setCheckInUrl] = useState<string>("");
  const [showQRCode, setShowQRCode] = useState(false);
  const [generatingQR, setGeneratingQR] = useState(false);

  // Debounce ref for tournament metadata field updates
  const tournamentFieldTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const pendingTournamentFieldsRef = useRef<Record<string, string | number | boolean | null>>({});
  const currentDraftForFieldsRef = useRef(currentDraft);
  currentDraftForFieldsRef.current = currentDraft;

  // Update tournament field with debounced API call
  const updateTournamentField = (
    field: string,
    value: string | number | boolean | null,
  ) => {
    if (!currentDraft || currentDraft.status === "integrated") return;

    updateCurrentDraft({ ...currentDraft, [field]: value });
    pendingTournamentFieldsRef.current[field] = value;

    if (tournamentFieldTimeoutRef.current) {
      clearTimeout(tournamentFieldTimeoutRef.current);
    }

    tournamentFieldTimeoutRef.current = setTimeout(async () => {
      const draft = currentDraftForFieldsRef.current;
      if (!draft) return;

      const pending = pendingTournamentFieldsRef.current;
      const rawDate = (pending.tournament_date ?? draft.tournament_date) as string;
      const formattedDate = rawDate ? rawDate.split("T")[0] : "";
      const updateData = {
        tournament_name: "",
        tournament_date: formattedDate,
        tournament_time: pending.tournament_time ?? draft.tournament_time,
        director_name: pending.director_name ?? draft.director_name,
        title: pending.title ?? draft.title,
        venue_id: pending.venue_id ?? draft.venue_id,
        start_points: pending.start_points ?? draft.start_points,
        allow_chat: pending.allow_chat ?? draft.allow_chat,
        allow_self_checkin: pending.allow_self_checkin ?? draft.allow_self_checkin,
      };

      pendingTournamentFieldsRef.current = {};

      try {
        const response = await fetch(
          `/api/tournament-drafts/${draft.id}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(updateData),
          },
        );

        if (!response.ok) {
          const errorText = await response.text();
          console.error("Failed to update tournament field:", errorText);
        }
      } catch (error) {
        console.error("Error updating tournament:", error);
      }
    }, 500);
  };

  // Update tournament director
  const updateTournamentDirector = async (admin: {
    playerUid: string;
    displayName: string;
  }) => {
    if (!currentDraft || currentDraft.status === "integrated") return;

    try {
      const updateData = {
        tournament_name: "",
        tournament_date: currentDraft.tournament_date,
        tournament_time: currentDraft.tournament_time,
        director_name: admin.displayName,
        tournament_director_uid: admin.playerUid,
        title: currentDraft.title,
        venue_id: currentDraft.venue_id,
        start_points: currentDraft.start_points,
        allow_chat: currentDraft.allow_chat,
        allow_self_checkin: currentDraft.allow_self_checkin,
      };

      const response = await fetch(
        `/api/tournament-drafts/${currentDraft.id}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(updateData),
        },
      );

      if (response.ok) {
        updateCurrentDraft({
          ...currentDraft,
          director_name: admin.displayName,
        });
      } else {
        const errorText = await response.text();
        console.error("Failed to update tournament director:", errorText);
      }
    } catch (error) {
      console.error("Error updating tournament director:", error);
    }
  };

  // Format date for input field
  const formatDateForInput = (isoDate: string) => {
    if (!isoDate) return "";
    return isoDate.split("T")[0];
  };

  // Clear tournament state and go back to selection
  const clearTournamentState = () => {
    setNewPlayerName("");
    setPlayerSearchResults([]);
    setShowPlayerDropdown(false);
    setIsSearching(false);
    clearHitmanSearchValuesRef.current();
    setShowIntegrationPreview(false);
    setIsIntegrating(false);
    setIsReverting(false);
    setLastUpdated(new Date());
    setCheckInUrl("");
    setShowQRCode(false);
    setGeneratingQR(false);
  };

  // Player search effect
  useEffect(() => {
    if (newPlayerName.length < 2) {
      setPlayerSearchResults([]);
      setShowPlayerDropdown(false);
      return;
    }

    const searchTimer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const response = await fetch(
          `/api/players/search?q=${encodeURIComponent(newPlayerName)}&name=true`,
        );
        const data = await response.json();
        setPlayerSearchResults(data);
        setShowPlayerDropdown(true);
      } catch (error) {
        console.error("Failed to search players:", error);
        setPlayerSearchResults([]);
        setShowPlayerDropdown(true);
      } finally {
        setIsSearching(false);
      }
    }, 300);

    return () => clearTimeout(searchTimer);
  }, [newPlayerName]);

  // Add player
  const addPlayer = async (playerData: {
    name: string;
    nickname?: string;
    uid?: string;
    isNew?: boolean;
  }) => {
    if (!currentDraft) return;

    try {
      const response = await fetch(
        `/api/tournament-drafts/${currentDraft.id}/players`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Admin-Screen": "FullAdmin",
          },
          body: JSON.stringify({
            player_name: playerData.name,
            player_nickname: playerData.nickname || null,
            player_uid: playerData.uid || null,
            is_new_player: playerData.isNew || false,
          }),
        },
      );

      if (response.ok) {
        onDataChangeRef.current();
        setNewPlayerName("");
        setShowPlayerDropdown(false);

        setTimeout(() => {
          const inputField = document.getElementById(
            "player-search-input",
          ) as HTMLInputElement;
          if (inputField) {
            inputField.focus();
          }
        }, 100);
      }
    } catch (error) {
      console.error("Error adding player:", error);
    }
  };

  // Update player with debounce and batching
  const updatePlayer = useCallback(
    async (playerId: number, field: string, value: string | number | null) => {
      try {
        const player = players.find((p) => p.id === playerId);
        if (!player) {
          console.error("Player not found:", playerId);
          return;
        }

        const fieldsToUpdate: Record<string, string | number | null> = {
          [field]: value,
        };

        // Auto-assign KO position when hitman is selected
        if (field === "hitman_name" && value) {
          if (player.ko_position === null) {
            // Use displayPlayers to include optimistic updates from recent KOs
            // This ensures correct position calculation when KOs happen in quick succession
            const usedKoPositions = displayPlayers
              .filter((p) => p.ko_position !== null && p.id !== playerId)
              .map((p) => p.ko_position!);

            const maxKoPosition =
              usedKoPositions.length > 0 ? Math.max(...usedKoPositions) : 0;
            const nextKoPosition = maxKoPosition + 1;
            fieldsToUpdate.ko_position = nextKoPosition;

            setToast({
              message: `Auto-assigned KO position ${nextKoPosition} to ${player.player_name}`,
              type: "info",
              undoAction: () => {
                updatePlayer(playerId, "ko_position", null);
                setToast(null);
              },
            });

            setTimeout(() => {
              setToast(null);
            }, 5000);
          }
        }

        // Optimistic update for hitman changes
        if (field === "hitman_name") {
          setOptimisticUpdate(playerId, {
            hitman_name: value as string | null,
            knockedout_at: value ? new Date().toISOString() : null,
            ...(fieldsToUpdate.ko_position !== undefined
              ? { ko_position: fieldsToUpdate.ko_position as number | null }
              : {}),
          });
        }

        // Knockouts save immediately
        const isKnockout =
          field === "hitman_name" &&
          value &&
          fieldsToUpdate.ko_position !== undefined;
        const isKnockoutClear = field === "ko_position" && value === null;

        if (isKnockout || isKnockoutClear) {
          if (isKnockoutClear) {
            fieldsToUpdate.hitman_name = null;
            setOptimisticUpdate(playerId, {
              hitman_name: null,
              ko_position: null,
              knockedout_at: null,
            });
            delete pendingUpdatesRef.current[playerId];
          }

          try {
            const response = await fetch(
              `/api/tournament-drafts/${currentDraft?.id}/players/batch`,
              {
                method: "PUT",
                headers: {
                  "Content-Type": "application/json",
                  "X-Admin-Screen": "FullAdmin",
                },
                body: JSON.stringify({
                  players: [{ id: playerId, ...fieldsToUpdate }],
                }),
              },
            );

            if (!response.ok) {
              let errorMessage = isKnockoutClear
                ? "Failed to clear knockout"
                : "Failed to save knockout";
              try {
                const errorData = await response.json();
                errorMessage =
                  errorData.userMessage || errorData.error || errorMessage;
              } catch {
                errorMessage = "Server error - Unable to save.";
              }
              alert(`⚠️ Error\n\n${errorMessage}`);
              if (currentDraft) {
                await loadPlayersRef.current(currentDraft.id);
              }
              onDataChangeRef.current();
              return;
            }

            await response.json();
          } catch (error) {
            console.error("Knockout save error:", error);
            alert(
              `⚠️ Network Error\n\nUnable to save. Please check your connection.`,
            );
            if (currentDraft) {
              await loadPlayersRef.current(currentDraft.id);
            }
            onDataChangeRef.current();
          }
          return;
        }

        // Non-knockout updates use debounced batching
        pendingUpdatesRef.current[playerId] = {
          ...pendingUpdatesRef.current[playerId],
          ...fieldsToUpdate,
        };

        if (globalUpdateTimeoutRef.current) {
          clearTimeout(globalUpdateTimeoutRef.current);
        }

        globalUpdateTimeoutRef.current = setTimeout(async () => {
          const playersToUpdate = { ...pendingUpdatesRef.current };
          if (Object.keys(playersToUpdate).length === 0) return;

          try {
            const updateArray = Object.entries(playersToUpdate).map(
              ([playerIdStr, updatedData]) => ({
                id: parseInt(playerIdStr),
                ...updatedData,
              }),
            );

            const response = await fetch(
              `/api/tournament-drafts/${currentDraft?.id}/players/batch`,
              {
                method: "PUT",
                headers: {
                  "Content-Type": "application/json",
                  "X-Admin-Screen": "FullAdmin",
                },
                body: JSON.stringify({
                  players: updateArray,
                }),
              },
            );

            if (!response.ok) {
              let errorMessage = "Failed to save changes";

              try {
                const errorData = await response.json();
                errorMessage =
                  errorData.userMessage || errorData.error || errorMessage;
              } catch {
                errorMessage =
                  "Server error - Unable to save changes. Please refresh the page and try again.";
              }

              alert(
                `⚠️ Error Saving Changes\n\n${errorMessage}\n\nPlease try again. If the problem persists, contact support.`,
              );

              if (currentDraft) {
                await loadPlayersRef.current(currentDraft.id);
              }
              onDataChangeRef.current();

              console.error("Save failed:", response.status, errorMessage);
              return;
            }

            await response.json();
          } catch (error) {
            console.error("Batch update error:", error);
            alert(
              `⚠️ Network Error\n\nUnable to save changes. Please check your connection and try again.\n\nIf the problem persists, contact support.`,
            );

            if (currentDraft) {
              await loadPlayersRef.current(currentDraft.id);
            }
            onDataChangeRef.current();
          } finally {
            pendingUpdatesRef.current = {};
            globalUpdateTimeoutRef.current = null;
          }
        }, 1500);
      } catch (error) {
        console.error("Error in updatePlayer:", error);
      }
    },
    [players, displayPlayers, currentDraft],
  );

  // Hitman manager hook
  const {
    hitmanSearchValues,
    hitmanDropdownVisible,
    hitmanHighlightedIndex,
    getHitmanCandidates,
    selectHitman,
    handleCrosshairClick,
    handleHitmanSearchChange,
    handleHitmanFocus,
    handleHitmanBlur,
    handleHitmanKeyDown,
    clearHitmanSearchValues,
  } = useHitmanManager({
    players,
    displayPlayers,
    updatePlayer,
  });

  clearHitmanSearchValuesRef.current = clearHitmanSearchValues;

  // Keep ref to currentDraft for cleanup
  const currentDraftRef = useRef(currentDraft);
  currentDraftRef.current = currentDraft;

  // Cleanup on unmount - flush pending updates
  useEffect(() => {
    return () => {
      if (globalUpdateTimeoutRef.current) {
        clearTimeout(globalUpdateTimeoutRef.current);
        globalUpdateTimeoutRef.current = null;
      }

      const pendingUpdates = pendingUpdatesRef.current;
      const draftId = currentDraftRef.current?.id;

      if (draftId && Object.keys(pendingUpdates).length > 0) {
        const updateArray = Object.entries(pendingUpdates).map(
          ([playerIdStr, updatedData]) => ({
            id: parseInt(playerIdStr),
            ...(updatedData as Record<string, unknown>),
          }),
        );

        const payload = JSON.stringify({ players: updateArray });
        const url = `/api/tournament-drafts/${draftId}/players/batch`;

        const sent = navigator.sendBeacon?.(
          url,
          new Blob([payload], { type: "application/json" }),
        );

        if (!sent) {
          fetch(url, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              "X-Admin-Screen": "FullAdmin",
            },
            body: payload,
            keepalive: true,
          }).catch(() => {});
        }
      }

      pendingUpdatesRef.current = {};
    };
  }, []);

  // Auto-calculate KO positions
  const autoCalculateKOPositions = async () => {
    if (!currentDraft) return;

    const playersWithKO = players.filter((p) => p.ko_position !== null);

    if (playersWithKO.length === 0) {
      alert("No players with KO positions found to fix.");
      return;
    }

    if (
      !confirm(
        `This will automatically reassign KO positions for ${playersWithKO.length} players to fix duplicates and gaps. Continue?`,
      )
    ) {
      return;
    }

    try {
      const sortedPlayers = [...playersWithKO].sort((a, b) => {
        if (a.ko_position === b.ko_position) {
          return a.player_name.localeCompare(b.player_name);
        }
        return (a.ko_position || 0) - (b.ko_position || 0);
      });

      const updatePromises = sortedPlayers.map((player, index) => {
        const newKOPosition = index + 1;

        if (player.ko_position !== newKOPosition) {
          return updatePlayer(player.id, "ko_position", newKOPosition);
        }
        return Promise.resolve();
      });

      await Promise.all(updatePromises);

      alert(
        `Successfully reassigned KO positions for ${sortedPlayers.length} players.\nPositions are now sequential from 1 to ${sortedPlayers.length}.`,
      );

      if (currentDraft) {
        await loadPlayersRef.current(currentDraft.id);
      }
    } catch (error) {
      console.error("Error auto-calculating KO positions:", error);
      alert("Failed to auto-calculate KO positions. Please try again.");
    }
  };

  // Remove player
  const removePlayer = async (playerId: number) => {
    try {
      const response = await fetch(
        `/api/tournament-drafts/${currentDraft?.id}/players/${playerId}`,
        {
          method: "DELETE",
          headers: {
            "X-Admin-Screen": "FullAdmin",
          },
        },
      );

      if (response.ok) {
        onDataChangeRef.current();
      }
    } catch (error) {
      console.error("Error removing player:", error);
    }
  };

  // Handle moving a knockout to a new position
  const handleMoveKnockout = async (
    playerId: number,
    afterPlayerId: number | null,
  ) => {
    try {
      const player = players.find((p) => p.id === playerId);
      if (!player || !player.knockedout_at) {
        console.error("Player not found or not knocked out:", playerId);
        return;
      }

      const response = await fetch(
        `/api/tournament-drafts/${currentDraft?.id}/players/${playerId}/move-knockout`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "X-Admin-Screen": "FullAdmin",
          },
          body: JSON.stringify({ afterPlayerId }),
        },
      );

      if (!response.ok) {
        throw new Error("Failed to move knockout");
      }

      setMoveKnockoutModal(null);
      onDataChange();
    } catch (error) {
      console.error("Error moving knockout:", error);
      alert(
        `Error moving knockout: ${error instanceof Error ? error.message : "Unknown error"}`,
      );
    }
  };

  // Export tournament
  const exportTournament = () => {
    if (!currentDraft || players.length === 0) return;
    exportTournamentAsText(currentDraft, players);
  };

  // Integrate tournament
  const integrateToMainSystem = async () => {
    if (!currentDraft) return;

    const validation = validateTournamentForIntegration(players);
    if (!validation.canIntegrate) {
      alert(`Cannot integrate tournament:\n\n${validation.errors.join("\n")}`);
      return;
    }

    if (
      !confirm(
        `Ready to integrate tournament with ${players.length} players?\n\nThis will calculate final placements based on KO positions and cannot be undone.`,
      )
    ) {
      return;
    }

    setIsIntegrating(true);

    try {
      const response = await fetch(
        `/api/tournament-drafts/${currentDraft.id}/integrate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        },
      );

      if (response.ok) {
        const result = await response.json();
        alert(
          `Tournament integrated successfully!\n\nPlayers: ${result.playersIntegrated}\n\nPlacements calculated based on KO positions.`,
        );

        clearTournamentState();
        onBackToSelection();
      } else {
        const errorData = await response.json();
        alert(`Integration failed: ${errorData.details || errorData.error}`);
      }
    } catch (error) {
      console.error("Integration error:", error);
      alert("Integration failed due to network error");
    } finally {
      setIsIntegrating(false);
    }
  };

  // Reload players
  const loadPlayersForTournament = async () => {
    onDataChangeRef.current();
    setLastUpdated(new Date());
  };

  // Generate QR code
  const generateCheckInQR = async () => {
    if (!currentDraft) return;

    setGeneratingQR(true);
    const baseURL = process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000";
    const leagueSlug = session?.user?.leagueSlug;
    const newCheckInUrl = `${baseURL}/l/${leagueSlug}/gameview/${currentDraft.id}`;
    setCheckInUrl(newCheckInUrl);
    setShowQRCode(true);
    setGeneratingQR(false);
  };

  // Keep refs updated
  useEffect(() => {
    loadPlayersRef.current = loadPlayersForTournament;
  });

  useEffect(() => {
    onDataChangeRef.current = onDataChange;
  });

  // Refresh data on entry
  useEffect(() => {
    if (currentDraft) {
      const timeoutId = setTimeout(() => {
        onDataChange();
      }, 100);
      return () => clearTimeout(timeoutId);
    }
  }, [currentDraft?.id, onDataChange]);

  // Mark a player who was on the way as here, with an undo for mis-taps
  const updateArrivalStatus = async (
    player: Player,
    arrivalStatus: "already_here" | "omw",
  ) => {
    if (!currentDraft || savingArrivalIds.includes(player.id)) return;
    const name = player.player_nickname || player.player_name;

    setSavingArrivalIds((prev) => [...prev, player.id]);
    try {
      const response = await fetch(
        `/api/tournament-drafts/${currentDraft.id}/players/${player.id}/arrival-status`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "X-Admin-Screen": "FullAdmin",
          },
          body: JSON.stringify({ arrival_status: arrivalStatus }),
        },
      );
      if (!response.ok) throw new Error(`Status ${response.status}`);

      onDataChangeRef.current();
      if (arrivalStatus === "already_here") {
        const hereToast = {
          message: `${name} is here`,
          type: "success" as const,
          undoAction: () => {
            setToast(null);
            updateArrivalStatus(player, "omw");
          },
        };
        setToast(hereToast);
        // Only clear this toast, not a newer one
        setTimeout(() => {
          setToast((current) => (current === hereToast ? null : current));
        }, 5000);
      }
    } catch (error) {
      console.error("Error updating arrival status:", error);
      setToast({
        message: `Could not update ${name}. Please try again.`,
        type: "warning",
      });
    } finally {
      setSavingArrivalIds((prev) => prev.filter((id) => id !== player.id));
    }
  };

  // Render player indicator
  const renderPlayerIndicator = (player: Player) => {
    return (
      <>
        {player.added_by === "self_checkin" && (
          <span
            className="inline-block w-2 h-2 bg-blue-500 rounded-full ml-2"
            title={`Self checked-in at ${player.checked_in_at ? new Date(player.checked_in_at).toLocaleTimeString() : "unknown time"}`}
          ></span>
        )}
        {player.arrival_status === "omw" &&
          (currentDraft?.status === "in_progress" ? (
            <button
              type="button"
              onClick={() => updateArrivalStatus(player, "already_here")}
              disabled={savingArrivalIds.includes(player.id)}
              className="inline-block px-2.5 py-1 bg-amber-100 text-amber-700 text-xs font-medium rounded border border-amber-300 hover:bg-amber-200 disabled:opacity-50 ml-2"
              title={`${player.player_name} is on their way. Tap when they are here.`}
              aria-label={`Mark ${player.player_name} as here`}
            >
              OTW
            </button>
          ) : (
            <span
              className="inline-block px-1.5 py-0.5 bg-amber-100 text-amber-700 text-xs rounded ml-2"
              title="Player is on their way"
            >
              OTW
            </span>
          ))}
      </>
    );
  };

  // Revert integration
  const revertIntegration = async () => {
    if (!currentDraft || currentDraft.status !== "integrated") {
      alert("Cannot revert: Tournament is not integrated");
      return;
    }

    const confirmMessage = `⚠️ REVERT INTEGRATION ⚠️

This will:
• Delete all entries from the main database for this tournament
• Keep all players, including new ones
• Restore the tournament to draft status for editing
• Allow you to make changes and re-integrate

This action affects the main tournament database. Are you sure you want to proceed?

Tournament: ${currentDraft.venue} - ${currentDraft.tournament_date}
Players: ${players.length}`;

    if (!confirm(confirmMessage)) {
      return;
    }

    setIsReverting(true);

    try {
      const response = await fetch(
        `/api/tournament-drafts/${currentDraft.id}/revert`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        },
      );

      if (response.ok) {
        const result = await response.json();

        alert(`Integration reverted successfully!

Deleted ${result.entriesDeleted} main database entries
Tournament restored to draft status

You can now edit the tournament and re-integrate when ready.`);

        updateCurrentDraft({ ...currentDraft, status: "in_progress" });
      } else {
        const errorData = await response.json();
        alert(`Revert failed: ${errorData.details || errorData.error}`);
      }
    } catch (error) {
      console.error("Revert error:", error);
      alert("Revert failed due to network error");
    } finally {
      setIsReverting(false);
    }
  };

  // Load league admins on mount and when needed
  const loadLeagueAdmins = useCallback(async () => {
    const leagueSlug = session?.user?.leagueSlug;
    if (!leagueSlug) return;

    setLoadingAdmins(true);
    try {
      const res = await fetch(`/api/${leagueSlug}/admins`);
      if (res.ok) {
        const data = await res.json();
        setLeagueAdmins(data.admins || []);
      }
    } catch (err) {
      console.error("Failed to fetch league admins:", err);
    } finally {
      setLoadingAdmins(false);
    }
  }, [session?.user?.leagueSlug]);

  useEffect(() => {
    loadLeagueAdmins();
  }, [loadLeagueAdmins]);

  // Tournament Entry Interface
  return (
    <div className="min-h-screen bg-gray-100 p-4">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-4 right-4 z-50 max-w-md animate-slide-in">
          <div
            className={`p-4 rounded-lg shadow-lg border ${
              toast.type === "info"
                ? "bg-blue-50 border-blue-200"
                : toast.type === "success"
                  ? "bg-green-50 border-green-200"
                  : "bg-yellow-50 border-yellow-200"
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1">
                <p
                  className={`text-sm font-medium ${
                    toast.type === "info"
                      ? "text-blue-800"
                      : toast.type === "success"
                        ? "text-green-800"
                        : "text-yellow-800"
                  }`}
                >
                  {toast.message}
                </p>
              </div>
              <div className="flex gap-2">
                {toast.undoAction && (
                  <button
                    onClick={toast.undoAction}
                    className="text-xs px-2 py-1 bg-white rounded border hover:bg-gray-50"
                  >
                    Undo
                  </button>
                )}
                <button
                  onClick={() => setToast(null)}
                  className="text-gray-400 hover:text-gray-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {hasPendingChanges && (
        <div className="text-yellow-600 fixed text-sm">Saving changes...</div>
      )}


      <div className="max-w-6xl mx-auto">
        {/* Tournament Status */}
        <div className="mb-6">
          {/* Action Buttons */}
          <div className="flex flex-row gap-2">
            <button
              onClick={() => {
                clearTournamentState();
                onBackToSelection();
              }}
              className="flex items-center gap-2 px-3 py-1 bg-gray-600 text-white rounded hover:bg-gray-700 text-sm"
            >
              <ArrowLeft size={16} />
              Back to Tournaments
            </button>

            <button
              onClick={exportTournament}
              className="flex items-center gap-2 px-3 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 text-sm"
            >
              <Download size={16} />
              Export
            </button>

            {/* QR Code */}
            {currentDraft?.status === "in_progress" && (
              <button
                onClick={generateCheckInQR}
                disabled={generatingQR}
                className="flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg transition-colors disabled:opacity-50"
              >
                <QrCode className="h-4 w-4" />
                {generatingQR ? "Generating..." : "QR"}
              </button>
            )}
          </div>

          {/* Tournament Info Header */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between my-5 gap-3">
            <div>
              {currentDraft?.title && (
                <h2 className="text-2xl font-bold text-cyan-700 mb-1">
                  {currentDraft.title}
                </h2>
              )}
              <h2 className="text-xl font-bold text-gray-900">
                {currentDraft?.venue} <br />{" "}
                {formatGameDate(currentDraft?.tournament_date || "")}
                {formatTime(currentDraft?.tournament_time) && (
                  <>
                    <br />
                    <span className="text-sm">
                      {formatTime(currentDraft?.tournament_time)}
                    </span>
                  </>
                )}
              </h2>
              <p className="text-gray-600">
                Director: {currentDraft?.director_name} | Players: {players.length}
              </p>

              {/* Competition Periods Display/Edit */}
              <div className="mt-2">
                {!editingPeriods ? (
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm text-gray-500">Periods:</span>
                    {periodsLoading ? (
                      <span className="text-xs text-gray-400">Loading...</span>
                    ) : draftPeriodIds.length > 0 ? (
                      <>
                        {availablePeriods
                          .filter((p) => draftPeriodIds.includes(p.id))
                          .map((period) => (
                            <span
                              key={period.id}
                              className={`text-xs px-2 py-0.5 rounded ${
                                period.period_type === "monthly"
                                  ? "bg-blue-100 text-blue-800"
                                  : "bg-green-100 text-green-800"
                              }`}
                            >
                              {period.name}
                            </span>
                          ))}
                      </>
                    ) : (
                      <span className="text-xs text-amber-600">None assigned</span>
                    )}
                    {currentDraft?.status === "in_progress" && (
                      <button
                        onClick={() => setEditingPeriods(true)}
                        className="text-xs text-blue-600 hover:text-blue-800 underline ml-2"
                      >
                        Edit
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="bg-gray-50 p-3 rounded-lg border">
                    <div className="text-sm font-medium text-gray-700 mb-2">
                      Select Competition Periods
                    </div>
                    <div className="space-y-2">
                      {groupPeriodsByType(availablePeriods, (p) => p.period_type).map((group) => (
                        <div key={group.type}>
                          <div className="text-xs font-medium text-gray-600 mb-1">
                            {group.label}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {group.periods.map((period) => {
                              const selected = draftPeriodIds.includes(period.id);
                              const isMonthly = group.type === "monthly";
                              return (
                                <label
                                  key={period.id}
                                  className={`flex items-center gap-1 px-2 py-0.5 rounded border cursor-pointer text-xs ${
                                    !selected
                                      ? "bg-white border-gray-300 text-gray-700 hover:bg-gray-100"
                                      : isMonthly
                                        ? "bg-blue-100 border-blue-500 text-blue-800"
                                        : "bg-green-100 border-green-500 text-green-800"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={selected}
                                    onChange={(e) => {
                                      const newIds = e.target.checked
                                        ? [...draftPeriodIds, period.id]
                                        : draftPeriodIds.filter((id) => id !== period.id);
                                      setDraftPeriodIds(newIds);
                                    }}
                                    className="sr-only"
                                  />
                                  {selected && (
                                    <Check size={10} className={isMonthly ? "text-blue-600" : "text-green-600"} />
                                  )}
                                  {period.name}
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex gap-2 mt-3">
                      <button
                        onClick={savePeriods}
                        disabled={savingPeriods}
                        className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs disabled:opacity-50"
                      >
                        {savingPeriods ? "Saving..." : "Save"}
                      </button>
                      <button
                        onClick={() => {
                          if (currentDraft?.period_ids) {
                            try {
                              const ids = JSON.parse(currentDraft.period_ids);
                              setDraftPeriodIds(Array.isArray(ids) ? ids : []);
                            } catch {
                              setDraftPeriodIds([]);
                            }
                          } else {
                            setDraftPeriodIds([]);
                          }
                          setEditingPeriods(false);
                        }}
                        className="px-3 py-1 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Last updated info */}
            <div className="flex items-center gap-3">
              <div className="text-sm text-gray-500">
                <div>Last updated: {lastUpdated.toLocaleTimeString()}</div>
                <div className="flex items-center gap-1 mt-1">
                  <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></div>
                  Auto-refreshing
                </div>
              </div>
            </div>
          </div>

          {/* Status Banner */}
          <div
            className={`p-3 flex flex-col sm:flex-row sm:justify-between gap-3 sm:gap-11 rounded-lg mb-4 ${
              currentDraft.status === "integrated"
                ? "bg-green-50 border border-green-200"
                : "bg-blue-50 border border-blue-200"
            }`}
          >
            <div>
              <span
                className={`font-medium ${
                  currentDraft.status === "integrated"
                    ? "text-green-900"
                    : "text-blue-900"
                }`}
              >
                Status:{" "}
                {currentDraft.status.charAt(0).toUpperCase() +
                  currentDraft.status.slice(1)}
              </span>
            </div>
            <div>
              <span
                className={`text-sm ${
                  currentDraft.status === "integrated"
                    ? "text-green-700"
                    : "text-blue-700"
                }`}
              >
                {currentDraft.status === "integrated"
                  ? "✅ Tournament completed and integrated"
                  : "🔄 Tournament in progress - players can check in"}
              </span>
              {currentDraft.status === "integrated" && (
                <div className="mt-3 space-y-2">
                  <div className="text-sm text-blue-700">
                    ✅ This tournament has been integrated into the main system.
                  </div>
                  <div className="flex items-center gap-3 pt-2 border-t border-blue-200">
                    <button
                      onClick={revertIntegration}
                      disabled={isReverting}
                      className="flex items-center gap-2 px-3 py-1 bg-orange-600 hover:bg-orange-700 disabled:bg-orange-400 text-white rounded text-sm transition-colors"
                    >
                      {isReverting ? (
                        <>
                          <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                          Reverting...
                        </>
                      ) : (
                        <>
                          <svg
                            className="w-4 h-4"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3"
                            />
                          </svg>
                          Revert to Draft
                        </>
                      )}
                    </button>
                    <span className="text-xs text-orange-700">
                      ⚠️ This will delete main database entries and restore draft status
                    </span>
                  </div>
                </div>
              )}
              {currentDraft.status === "in_progress" && (
                <div className="mt-2 text-sm text-blue-700">
                  📝 Draft mode - You can add/edit players and then integrate when ready.
                </div>
              )}
            </div>
            {/* Integration Preview */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowIntegrationPreview(!showIntegrationPreview)}
                disabled={
                  players.length === 0 ||
                  currentDraft?.status === "integrated"
                }
                className={`px-3 py-1 text-sm flex items-center gap-2 ${
                  players.length > 0 && currentDraft?.status !== "integrated"
                    ? "bg-blue-600 hover:bg-blue-700 text-white"
                    : "bg-gray-400 text-gray-200 cursor-not-allowed"
                }`}
              >
                <Trophy className="h-4 w-4" />
                {currentDraft?.status === "integrated"
                  ? "Already Integrated"
                  : showIntegrationPreview
                    ? "Hide Integration Preview"
                    : "Preview Integration"}
              </button>
            </div>
          </div>
          {showIntegrationPreview &&
            players.length > 0 &&
            currentDraft.status !== "integrated" && (
              <TournamentValidationStatus
                players={players}
                isIntegrated={false}
                isIntegrating={isIntegrating}
                onIntegrate={integrateToMainSystem}
                onAutoCalculateKOPositions={autoCalculateKOPositions}
                pendingClaimsCount={pendingClaimsCountProp}
                onOpenClaimsDrawer={onOpenClaimsDrawer}
              />
            )}
        </div>

        {showQRCode && (
          <QRCodeModal
            checkInUrl={checkInUrl}
            showQRCode={showQRCode}
            setShowQRCode={setShowQRCode}
            currentDraft={currentDraft}
          />
        )}

        {/* Move Knockout Modal */}
        {moveKnockoutModal && (
          <MoveKnockoutModal
            playerId={moveKnockoutModal.playerId}
            playerName={moveKnockoutModal.playerName}
            knockedOutPlayers={players.filter((p) => p.knockedout_at)}
            totalPlayers={players.length}
            onMove={handleMoveKnockout}
            onClose={() => setMoveKnockoutModal(null)}
          />
        )}

        {/* Trigger Assignment Modal */}
        {triggerAssignmentModal && currentDraft && (
          <TriggerAssignmentModal
            isOpen={true}
            onClose={() => setTriggerAssignmentModal(null)}
            draftId={currentDraft.id}
            player={{
              id: triggerAssignmentModal.playerId,
              player_name: triggerAssignmentModal.playerName,
              player_nickname: triggerAssignmentModal.playerNickname,
            }}
            onAssignmentChange={refetchTriggerAssignments}
          />
        )}

        {/* Tournament Metadata */}
        <div className="grid grid-cols-1 lg:grid-cols-6 gap-4 mb-6">
          {/* Date & Time */}
          <div className="grid grid-cols-2 lg:contents gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-900 mb-1">
                Date
              </label>
              <input
                type="date"
                value={formatDateForInput(currentDraft?.tournament_date || "")}
                onChange={(e) => {
                  const dateValue = e.target.value;
                  if (dateValue && /^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
                    updateTournamentField("tournament_date", dateValue);
                  }
                }}
                className="w-full px-3 py-2 border rounded text-black"
                disabled={currentDraft?.status === "integrated"}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-900 mb-1">
                Time
              </label>
              <input
                type="time"
                value={currentDraft?.tournament_time || ""}
                onChange={(e) =>
                  updateTournamentField("tournament_time", e.target.value)
                }
                className="w-full px-3 py-2 border rounded text-black"
                disabled={currentDraft?.status === "integrated"}
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-900 mb-1">
              Venue
            </label>
            <div className="w-full px-3 py-2 border rounded text-black bg-gray-50">
              {currentDraft?.venue || "No venue set"}
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-900 mb-1">
              Game Title
            </label>
            <textarea
              rows={1}
              value={
                currentDraft?.title ||
                `${currentDraft?.venue || "Tournament"} - ${
                  currentDraft?.tournament_date
                    ? new Date(currentDraft.tournament_date).toLocaleDateString(
                        "en-US",
                        {
                          month: "2-digit",
                          day: "2-digit",
                          year: "numeric",
                        },
                      )
                    : ""
                }`
              }
              onChange={(e) => updateTournamentField("title", e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
              className="w-full px-3 py-2 border rounded text-black resize-none overflow-hidden"
              placeholder="Custom game title"
              disabled={currentDraft?.status === "integrated"}
            />
          </div>
          {/* Director & Start Points */}
          <div className="grid grid-cols-2 lg:contents gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-900 mb-1">
                Director
              </label>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowEntryTDDropdown(!showEntryTDDropdown)}
                  disabled={currentDraft?.status === "integrated"}
                  className={`w-full px-3 py-2 border rounded text-black text-left bg-white flex items-center justify-between ${
                    currentDraft?.status === "integrated" ? "opacity-50 cursor-not-allowed" : ""
                  }`}
                >
                  <span className={currentDraft?.director_name ? "text-black" : "text-gray-500"}>
                    {currentDraft?.director_name || "Select director..."}
                  </span>
                  <ChevronDown size={16} />
                </button>

                {showEntryTDDropdown && (
                  <div className="absolute z-10 w-full mt-1 bg-white border rounded shadow-lg max-h-60 overflow-y-auto">
                    {loadingAdmins ? (
                      <div className="px-3 py-2 text-gray-500">Loading...</div>
                    ) : leagueAdmins.length === 0 ? (
                      <div className="px-3 py-2 text-gray-500">No admins found</div>
                    ) : (
                      leagueAdmins.map((admin) => {
                        const displayName = admin.nickname
                          ? admin.nickname
                          : `${admin.firstName || ""} ${admin.lastName || ""}`.trim() || admin.playerUid;
                        return (
                          <button
                            key={admin.playerUid}
                            type="button"
                            onClick={() => {
                              updateTournamentDirector({
                                playerUid: admin.playerUid,
                                displayName,
                              });
                              setShowEntryTDDropdown(false);
                            }}
                            className={`w-full px-3 py-2 text-left hover:bg-gray-100 text-black ${
                              currentDraft?.director_name === displayName ? "bg-blue-50" : ""
                            }`}
                          >
                            {displayName}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-900 mb-1">
                Start Points
              </label>
              <input
                type="number"
                value={currentDraft?.start_points || 0}
                onChange={(e) =>
                  updateTournamentField(
                    "start_points",
                    parseInt(e.target.value) || 0,
                  )
                }
                className="w-full px-3 py-2 border rounded text-black"
                disabled={currentDraft?.status === "integrated"}
              />
            </div>
          </div>
        </div>

        {/* Game Options */}
        <div className="mb-6 p-4 bg-gray-50 rounded border">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="flex items-center justify-between">
              <div>
                <label className="block text-sm font-medium text-gray-900">
                  Chat
                </label>
              </div>
              <select
                value={
                  (currentDraft?.allow_chat ?? leagueGameDefaults.allowChat)
                    ? "on"
                    : "off"
                }
                onChange={(e) => {
                  updateTournamentField("allow_chat", e.target.value === "on");
                }}
                className="px-3 py-1.5 border rounded text-black text-sm"
                disabled={currentDraft?.status === "integrated"}
              >
                <option value="on">On</option>
                <option value="off">Off</option>
              </select>
            </div>
            <div className="flex items-center justify-between">
              <div>
                <label className="block text-sm font-medium text-gray-900">
                  Self Check-In
                </label>
              </div>
              <select
                value={
                  (currentDraft?.allow_self_checkin ??
                  leagueGameDefaults.allowSelfCheckIn)
                    ? "on"
                    : "off"
                }
                onChange={(e) => {
                  updateTournamentField(
                    "allow_self_checkin",
                    e.target.value === "on",
                  );
                }}
                className="px-3 py-1.5 border rounded text-black text-sm"
                disabled={currentDraft?.status === "integrated"}
              >
                <option value="on">On</option>
                <option value="off">Off</option>
              </select>
            </div>
          </div>
        </div>

        {/* Blind Schedule Selector & Game Timer */}
        <div className="mb-6">
          {/* Blind Schedule Selector */}
          <Card className="mb-4">
            <CardHeader>
              <CardTitle className="text-lg">Blind Schedule</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 sm:flex-wrap">
                <label className="text-sm font-medium text-gray-700">
                  Schedule Type:
                </label>
                <select
                  value={currentDraft.blind_schedule || ""}
                  onChange={async (e) => {
                    const newSchedule = e.target.value;
                    try {
                      const response = await fetch(
                        `/api/tournament-drafts/${currentDraft.id}`,
                        {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            blind_schedule: newSchedule,
                          }),
                        },
                      );

                      if (response.ok) {
                        updateCurrentDraft({
                          ...currentDraft,
                          blind_schedule: newSchedule,
                          custom_blind_levels: null,
                        });
                        socket.emit("timer:changeSchedule", {
                          tournamentId: currentDraft.id,
                          scheduleId: newSchedule,
                        });
                      } else {
                        console.error("Failed to update blind schedule");
                      }
                    } catch (error) {
                      console.error("Error updating blind schedule:", error);
                    }
                  }}
                  className="w-full sm:w-auto px-3 py-2 border border-gray-300 text-black rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  disabled={currentDraft.status === "integrated"}
                >
                  {leagueSchedules.length === 0 && (
                    <option value="">Loading schedules...</option>
                  )}
                  {leagueSchedules.filter((s) => !s.isSystem).length > 0 && (
                    <optgroup label="League Schedules">
                      {leagueSchedules
                        .filter((s) => !s.isSystem)
                        .map((s) => (
                          <option key={s.id} value={String(s.id)}>
                            {s.name}
                            {s.description ? ` - ${s.description}` : ""}
                          </option>
                        ))}
                    </optgroup>
                  )}
                  <optgroup label="System Schedules">
                    {leagueSchedules
                      .filter((s) => s.isSystem)
                      .map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.name}
                          {s.description ? ` - ${s.description}` : ""}
                        </option>
                      ))}
                  </optgroup>
                </select>
                <button
                  onClick={() => setShowBlindEditModal(true)}
                  className="px-3 py-2 bg-gray-100 text-gray-700 rounded-md hover:bg-gray-200 transition-colors text-sm font-medium"
                  disabled={currentDraft.status === "integrated"}
                >
                  Edit Blind Schedule
                </button>
                {currentDraft.custom_blind_levels && (
                  <span className="text-sm text-blue-600 font-medium">
                    (Customized)
                  </span>
                )}
                {currentDraft.status === "integrated" && (
                  <span className="text-sm text-gray-500">
                    Cannot change schedule for integrated tournaments
                  </span>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Blind Schedule Edit Modal */}
          <BlindScheduleEditModal
            isOpen={showBlindEditModal}
            onClose={() => setShowBlindEditModal(false)}
            tournamentId={currentDraft.id}
            currentScheduleId={currentDraft.blind_schedule || "1"}
            currentScheduleName={
              leagueSchedules.find(
                (s) =>
                  String(s.id) === String(currentDraft.blind_schedule ?? ""),
              )?.name ?? "Custom"
            }
            customLevels={
              currentDraft.custom_blind_levels
                ? (JSON.parse(currentDraft.custom_blind_levels) as BlindLevel[])
                : (leagueSchedules.find(
                    (s) =>
                      String(s.id) === String(currentDraft.blind_schedule ?? ""),
                  )?.levels ?? null)
            }
            isCustomized={Boolean(currentDraft.custom_blind_levels)}
            currentTimerLevel={currentTimerLevel}
            onSave={async (levels: BlindLevel[]) => {
              const customLevelsJson = JSON.stringify(levels);
              try {
                const response = await fetch(
                  `/api/tournament-drafts/${currentDraft.id}`,
                  {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      custom_blind_levels: customLevelsJson,
                    }),
                  },
                );

                if (response.ok) {
                  updateCurrentDraft({
                    ...currentDraft,
                    custom_blind_levels: customLevelsJson,
                  });
                  socket.emit("timer:updateLevels", {
                    tournamentId: currentDraft.id,
                    levels: levels,
                  });
                } else {
                  throw new Error("Failed to save custom blind levels");
                }
              } catch (error) {
                console.error("Error saving blind schedule:", error);
                throw error;
              }
            }}
            onSavedToLeague={loadBlindSchedules}
          />

          {/* Game Timer */}
          <GameTimer
            tournamentId={currentDraft.id}
            playersRemaining={playersRemaining}
            isAdmin={true}
            blindScheduleName={getBlindScheduleDisplayName(
              currentDraft,
              leagueSchedules,
            )}
          />
        </div>

        {/* Add Player Section */}
        {currentDraft?.status !== "integrated" && (
          <div className="mb-6">
            <label className="block text-sm font-medium text-gray-900 mb-1">
              Add Playerz
            </label>
            <div className="relative">
              <textarea
                rows={1}
                value={newPlayerName}
                onChange={(e) => setNewPlayerName(e.target.value)}
                onFocus={() => {
                  if (newPlayerName.length >= 2) {
                    setShowPlayerDropdown(true);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.preventDefault();
                }}
                className="w-full px-3 py-2 pr-8 border rounded text-black resize-none overflow-hidden"
                placeholder="Start typing player name..."
                id="player-search-input"
              />

              {showPlayerDropdown && (
                <button
                  type="button"
                  onClick={() => setShowPlayerDropdown(false)}
                  className="absolute right-2 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 focus:outline-none"
                >
                  <X size={16} />
                </button>
              )}

              {showPlayerDropdown && (
                <PlayerSearchDropdown
                  searchResults={playerSearchResults}
                  isSearching={isSearching}
                  checkedInPlayers={players
                    .filter((p) => p.player_name)
                    .map((p) => ({
                      player_uid: p.player_uid,
                      player_name: p.player_name,
                    }))}
                  onSelectPlayer={(player) =>
                    addPlayer({
                      name: player.Name,
                      nickname: player.nickname ?? undefined,
                      uid: player.UID,
                    })
                  }
                  onAddNewPlayer={(name) => addPlayer({ name, isNew: true })}
                  showAddNewOption={true}
                  newPlayerName={newPlayerName}
                />
              )}
            </div>
          </div>
        )}

        {/* Tournament Summary */}
        {displayPlayers.length > 0 && (
          <div className="mb-6 p-4 bg-gray-50 rounded">
            <h4 className="font-semibold text-black mb-2">
              Tournament Summary
            </h4>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div>
                <span className="text-black">Total Players:</span>
                <span className="ml-2 text-black font-medium">
                  {displayPlayers.length}
                </span>
              </div>
              <div>
                <span className="text-black">Players Remaining:</span>
                <span className="ml-2 text-black font-medium">
                  {displayPlayers.length -
                    displayPlayers.filter((p) => p.hitman_name !== null).length}
                </span>
              </div>
              <div>
                <span className="text-black">New Players:</span>
                <span className="ml-2 font-medium text-black">
                  {displayPlayers.filter((p) => p.is_new_player).length}
                </span>
              </div>
              <div>
                <span className="text-black">With Hitmen:</span>
                <span className="ml-2 font-medium text-black">
                  {displayPlayers.filter((p) => p.hitman_name !== null).length}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Players List */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <h3
                className="text-lg font-semibold text-gray-900 cursor-pointer hover:text-blue-600 transition-colors"
                onClick={resetToDefaultSort}
                title={
                  sortBy === "insertion"
                    ? `Click to sort ${sortOrder === "desc" ? "oldest first" : "newest first"}`
                    : "Click to sort by insertion order (newest first)"
                }
              >
                Players ({sortedPlayers.length})
              </h3>
              {sortBy === "insertion" && (
                <span className="text-sm text-blue-600 bg-blue-50 px-2 py-1 rounded flex items-center gap-1">
                  Insertion Order
                  <span className="text-xs">
                    {sortOrder === "desc" ? "↓" : "↑"}
                  </span>
                </span>
              )}
            </div>
          </div>

          {sortedPlayers.length === 0 ? (
            <div className="text-center py-8 text-gray-500">
              No players added yet. Start typing a name above to add players.
            </div>
          ) : (
            <div className="space-y-2">
              {/* Column Headers */}
              <div className="grid grid-cols-1 md:grid-cols-[3fr,1fr,2fr,1fr,1fr] gap-2 p-3 border-b-2 border-gray-300 bg-gray-50 font-semibold text-gray-700">
                <div
                  className={`flex items-center gap-1 cursor-pointer hover:text-blue-600 ${sortBy === "name" ? "bg-blue-100 text-blue-700 px-2 py-1 rounded -ml-2" : ""}`}
                  onClick={() => handleSort("name")}
                >
                  Player Name
                  {sortBy === "name" && (
                    <span className="text-xs">
                      {sortOrder === "asc" ? "↑" : "↓"}
                    </span>
                  )}
                </div>
                <div
                  className={`flex items-center gap-1 cursor-pointer hover:text-blue-600 ${sortBy === "checked_in_at" ? "bg-blue-100 text-blue-700 px-2 py-1 rounded" : ""}`}
                  onClick={() => handleSort("checked_in_at")}
                >
                  Time
                  {sortBy === "checked_in_at" && (
                    <span className="text-xs">
                      {sortOrder === "asc" ? "↑" : "↓"}
                    </span>
                  )}
                </div>
                <div>Hitman</div>
                <div
                  className={`flex items-center gap-1 cursor-pointer hover:text-blue-600 ${sortBy === "ko_position" ? "bg-blue-100 text-blue-700 px-2 py-1 rounded" : ""}`}
                  onClick={() => handleSort("ko_position")}
                >
                  KO #
                  {sortBy === "ko_position" && (
                    <span className="text-xs">
                      {sortOrder === "asc" ? "↑" : "↓"}
                    </span>
                  )}
                </div>
                <div className="text-center">Actions</div>
              </div>

              {/* Player Rows */}
              {sortedPlayers.map((player) => (
                <PlayerRow
                  key={player.id}
                  player={player}
                  isIntegrated={currentDraft?.status === "integrated"}
                  hitmanSearchValue={
                    hitmanSearchValues[player.id] ?? player.hitman_name ?? ""
                  }
                  hitmanDropdownVisible={
                    hitmanDropdownVisible[player.id] ?? false
                  }
                  hitmanHighlightedIndex={
                    hitmanHighlightedIndex[player.id] ?? -1
                  }
                  hitmanCandidates={getHitmanCandidates(
                    player.id,
                    hitmanSearchValues[player.id] || "",
                  )}
                  calculatedKoPosition={koPositionsMap.get(player.id) ?? null}
                  totalPlayers={players.length}
                  onHitmanSearchChange={(value) =>
                    handleHitmanSearchChange(player.id, value)
                  }
                  onHitmanFocus={() => handleHitmanFocus(player.id)}
                  onHitmanBlur={() => handleHitmanBlur(player.id)}
                  onHitmanKeyDown={(e) => handleHitmanKeyDown(player.id, e)}
                  onHitmanSelect={(hitmanName) =>
                    selectHitman(player.id, hitmanName)
                  }
                  onCrosshairClick={() => handleCrosshairClick(player.id)}
                  onMoveKnockout={() =>
                    setMoveKnockoutModal({
                      playerId: player.id,
                      playerName: player.player_name,
                    })
                  }
                  triggerAssignments={getPlayerAssignments(player.id)}
                  onTriggerClick={() =>
                    setTriggerAssignmentModal({
                      playerId: player.id,
                      playerName: player.player_name,
                      playerNickname: player.player_nickname,
                    })
                  }
                  bonusPointsEnabled={bonusPointsEnabled}
                  onRemove={() => {
                    if (
                      confirm(`Remove ${player.player_name} from tournament?`)
                    ) {
                      removePlayer(player.id);
                    }
                  }}
                  renderPlayerIndicator={renderPlayerIndicator}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Floating Action History Button */}
      {currentDraft?.status === "in_progress" && (
        <button
          onClick={() => setShowActionHistory(true)}
          className="fixed bottom-0 right-0 z-40 flex flex-col items-center justify-center w-16 h-16 bg-gray-800 hover:bg-gray-700 text-white rounded-tl-xl shadow-lg transition-all border-t border-l border-gray-600"
          title="View action history (Ctrl+Z to undo)"
        >
          <History className="h-5 w-5" />
          {actionHistory.filter((a) => a.status === "applied").length > 0 && (
            <span className="text-xs text-cyan-400 font-medium">
              {actionHistory.filter((a) => a.status === "applied").length}
            </span>
          )}
        </button>
      )}

      {/* Action History Drawer */}
      <ActionHistoryDrawer
        isOpen={showActionHistory}
        onClose={() => setShowActionHistory(false)}
        actions={actionHistory}
        canUndo={canUndo}
        onUndo={triggerUndo}
        isUndoing={isUndoing}
        gameName={currentDraft?.title || currentDraft?.venue || "Tournament"}
      />
    </div>
  );
}
