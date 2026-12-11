// components/TournamentFeed/TournamentFeed.tsx

"use client";

import React, {
  useRef,
  useEffect,
  useLayoutEffect,
  useState,
  useMemo,
  useCallback,
} from "react";
import { createPortal } from "react-dom";
import { useSession } from "next-auth/react";
import { useTournamentFeed } from "@/lib/realtime/hooks/useTournamentFeed";
import { FeedItem } from "./FeedItem";
import { FeedInput } from "./FeedInput";
import { ReactionBalance } from "./ReactionBalance";
import { HitmanClaimModal } from "./HitmanClaimModal";
import { KnockoutReportModal } from "./KnockoutReportModal";
import { ReactionType } from "@/types";
import {
  MessageSquare,
  Loader2,
  AlertCircle,
  RefreshCw,
  Megaphone,
  MessageCircle,
  Trophy,
  Users,
  Skull,
  Zap,
} from "lucide-react";
import { Player, TriggerAssignment } from "@/lib/realtime/types";
import PlayerAvatar from "@/components/ui/PlayerAvatar";

type FeedTab = "all" | "td" | "chat" | "players" | "eliminated" | "allPlayers";

// Compact trigger badges for player cards with hold-to-view modal
function PlayerTriggerBadges({
  assignments,
  playerName
}: {
  assignments?: TriggerAssignment[];
  playerName?: string;
}) {
  const [showModal, setShowModal] = useState(false);
  const [position, setPosition] = useState({ x: 0, y: 0 });

  if (!assignments || assignments.length === 0) return null;

  const totalPoints = assignments.reduce((sum, a) => sum + a.totalPoints, 0);
  const totalQuantity = assignments.reduce((sum, a) => sum + a.quantity, 0);

  const handlePressStart = (e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation();
    e.preventDefault();

    // Get coordinates from touch or mouse event
    let clientX: number, clientY: number;
    if ('touches' in e) {
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    } else {
      clientX = e.clientX;
      clientY = e.clientY;
    }

    setPosition({ x: clientX, y: clientY });
    setShowModal(true);
  };

  const handlePressEnd = () => {
    setShowModal(false);
  };

  // Calculate modal position - appear above the tap point, centered horizontally
  const modalStyle: React.CSSProperties = {
    position: 'fixed',
    left: Math.max(16, Math.min(position.x - 140, window.innerWidth - 296)), // 280px width + 16px margin
    top: Math.max(16, position.y - 120), // Position above tap point
    zIndex: 9999,
    pointerEvents: 'none',
  };

  return (
    <>
      <button
        onMouseDown={handlePressStart}
        onMouseUp={handlePressEnd}
        onMouseLeave={handlePressEnd}
        onTouchStart={handlePressStart}
        onTouchEnd={handlePressEnd}
        onTouchCancel={handlePressEnd}
        className="inline-flex items-center gap-0.5 px-1 py-0.5 bg-yellow-500/20 text-yellow-300 text-[10px] rounded border border-yellow-500/30 select-none touch-none"
      >
        {assignments.length === 1 && assignments[0].triggerType.icon ? (
          <span className="text-xs">{assignments[0].triggerType.icon}</span>
        ) : (
          <Zap size={8} className="text-yellow-400" />
        )}
        {totalQuantity > 1 && (
          <span className="font-medium">{totalQuantity}</span>
        )}
      </button>

      {/* Trigger Details Modal - shows while holding, rendered via Portal */}
      {showModal && typeof document !== 'undefined' && createPortal(
        <div style={modalStyle}>
          <div className="rounded-lg shadow-2xl w-[280px] overflow-hidden border-2 border-yellow-600" style={{ backgroundColor: '#1a1a1a' }}>
            <div className="p-3 space-y-2" style={{ backgroundColor: '#1a1a1a' }}>
              {assignments.map((assignment) => (
                <div
                  key={assignment.id}
                  className="flex items-center justify-between gap-3 px-2 py-1.5 rounded"
                  style={{ backgroundColor: '#252525' }}
                >
                  <div className="flex items-center gap-2">
                    {assignment.triggerType.icon ? (
                      <span className="text-lg">{assignment.triggerType.icon}</span>
                    ) : (
                      <Zap size={14} className="text-yellow-400" />
                    )}
                    <span className="text-gray-100 text-sm">{assignment.triggerType.name}</span>
                  </div>
                  <div className="text-right">
                    <div className="text-yellow-300 font-medium text-sm">+{assignment.totalPoints}</div>
                    {assignment.quantity > 1 && (
                      <div className="text-gray-400 text-xs">
                        {assignment.quantity} × {assignment.triggerType.points}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="px-4 py-2 border-t border-yellow-600 flex justify-between items-center" style={{ backgroundColor: '#2a2000' }}>
              <span className="text-gray-300 text-xs">Total Bonus</span>
              <span className="text-yellow-200 font-bold">+{totalPoints} pts</span>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

interface TournamentFeedProps {
  tournamentId: number;
  /** Maximum height for the feed container (default: 400px) */
  maxHeight?: string;
  /** Show the message input (default: true) */
  showInput?: boolean;
  /** Admin mode - shows delete buttons on messages (default: false) */
  isAdmin?: boolean;
  totalPlayers?: number;
  /** Starting points for the tournament (used to calculate total points earned) */
  startPoints?: number;
  /** Player list for the "Players" tab - tab only shows when provided */
  players?: Player[];
  /** Whether chat is allowed for this tournament (default: true) */
  allowChat?: boolean;
}

function PlayersGrid({
  players,
  variant = "active",
  totalPlayers,
  onPlayerClick,
}: {
  players: Player[];
  variant?: "active" | "eliminated";
  totalPlayers?: number;
  onPlayerClick?: (player: Player) => void;
}) {
  const isEliminated = variant === "eliminated";
  const emptyLabel = isEliminated
    ? "No eliminated players"
    : "No remaining players";
  const gridBorder = isEliminated ? "border-red-500/20" : "border-cyan-500/20";
  const gridBg = isEliminated ? "bg-gray-800/40" : "bg-gray-800/60";
  const textColor = isEliminated ? "text-red-300" : "text-cyan-200";

  if (players.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
        <Users className="h-10 w-10 text-gray-600 mb-3" />
        <p className="text-gray-500 text-sm">{emptyLabel}</p>
      </div>
    );
  }

  // For eliminated players, maintain sort order (most recent KO first)
  // For active players, split by photo status for visual grouping
  if (isEliminated) {
    // Calculate KO positions based on eliminated_at order (consistent with admin screens)
    // Players are already sorted by eliminated_at (newest first), so we can derive positions
    const koPositionMap = new Map<number, number>();
    const sortedByTime = [...players].sort((a, b) => {
      const timeA = a.eliminated_at ? new Date(a.eliminated_at).getTime() : 0;
      const timeB = b.eliminated_at ? new Date(b.eliminated_at).getTime() : 0;
      if (timeA !== timeB) return timeA - timeB; // oldest first for position calculation
      return a.id - b.id;
    });
    sortedByTime.forEach((p, idx) => koPositionMap.set(p.id, idx + 1));

    return (
      <div className="p-3">
        <div className="flex flex-wrap gap-1.5">
          {players.map((player) => {
            const hasPhoto = player.photo_url && player.photo_url.trim() !== "";
            // Calculate placement from eliminated_at order
            const koPosition = koPositionMap.get(player.id);
            const placement =
              player.placement ||
              (totalPlayers && koPosition
                ? totalPlayers - koPosition + 1
                : null);
            return (
              <div
                key={player.id}
                className={`flex items-center gap-1.5 px-2 py-1 ${gridBg} rounded border ${gridBorder} opacity-75`}
              >
                {placement && (
                  <span className="text-xs text-gray-500 font-medium min-w-[1.25rem] text-center">
                    {placement}
                  </span>
                )}
                {hasPhoto && (
                  <PlayerAvatar
                    photoUrl={player.photo_url}
                    name={player.nickname || player.name}
                    uid={player.uid}
                    size="sm"
                    showFallback={false}
                  />
                )}
                <span className={`text-xs ${textColor}`}>
                  {player.nickname || player.name}
                </span>
                <PlayerTriggerBadges assignments={player.trigger_assignments} playerName={player.nickname || player.name} />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // Active players: group by photo status for visual appeal
  const withPhoto = players.filter(
    (p) => p.photo_url && p.photo_url.trim() !== "",
  );
  const withoutPhoto = players.filter(
    (p) => !p.photo_url || p.photo_url.trim() === "",
  );

  const isClickable = !isEliminated && onPlayerClick;
  const clickableStyles = isClickable
    ? "cursor-pointer hover:border-cyan-400/60 hover:bg-cyan-500/10 active:scale-95 transition-all"
    : "";

  // Helper to render pending report indicator
  const PendingReportIndicator = ({ player }: { player: Player }) => {
    if (player.ko_report_status !== 'pending') return null;
    return (
      <div className="relative flex-shrink-0">
        <Skull className="h-4 w-4 text-orange-400 animate-pulse" />
        <span className="absolute -bottom-0.5 -right-0.5 text-[6px] bg-orange-500 text-white px-0.5 rounded font-bold">
          ?
        </span>
      </div>
    );
  };

  return (
    <div className="p-3 space-y-3">
      {withPhoto.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {withPhoto.map((player) => (
            <div
              key={player.id}
              onClick={() => isClickable && onPlayerClick(player)}
              className={`flex items-center gap-2 px-2 py-1.5 ${gridBg} rounded border ${player.ko_report_status === 'pending' ? 'border-orange-500/40' : gridBorder} ${clickableStyles}`}
            >
              <PlayerAvatar
                photoUrl={player.photo_url}
                name={player.nickname || player.name}
                uid={player.uid}
                size="sm"
                showFallback={false}
              />
              <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                <span className={`text-xs ${textColor} truncate`}>
                  {player.nickname || player.name}
                </span>
                <PlayerTriggerBadges assignments={player.trigger_assignments} playerName={player.nickname || player.name} />
              </div>
              <PendingReportIndicator player={player} />
            </div>
          ))}
        </div>
      )}
      {withoutPhoto.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {withoutPhoto.map((player) => (
            <span
              key={player.id}
              onClick={() => isClickable && onPlayerClick(player)}
              className={`text-xs ${textColor} px-2 py-1 ${gridBg} rounded border ${player.ko_report_status === 'pending' ? 'border-orange-500/40' : gridBorder} ${clickableStyles} flex items-center gap-1`}
            >
              {player.nickname || player.name}
              <PlayerTriggerBadges assignments={player.trigger_assignments} playerName={player.nickname || player.name} />
              <PendingReportIndicator player={player} />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function TournamentFeed({
  tournamentId,
  maxHeight = "400px",
  showInput = true,
  isAdmin = false,
  totalPlayers,
  startPoints = 0,
  players,
  allowChat = true,
}: TournamentFeedProps) {
  const { data: session } = useSession();
  const {
    items,
    loading,
    loadingMore,
    error,
    hasMore,
    loadMore,
    postMessage,
    posting,
    canPost,
    refresh,
    deleteItem,
    addReaction,
    reactionBalance,
  } = useTournamentFeed(tournamentId);

  const handleReact = useCallback(
    (itemId: string, reactionType: ReactionType, count: number) => {
      addReaction(itemId, reactionType, count);
    },
    [addReaction],
  );

  const [activeTab, setActiveTab] = useState<FeedTab>("all");
  const feedContainerRef = useRef<HTMLDivElement>(null);
  const isAtTopRef = useRef(true);

  // Hitman claim state
  const [claimModalOpen, setClaimModalOpen] = useState(false);
  const [claimTarget, setClaimTarget] = useState<{
    knockoutPlayerId: number;
    eliminatedPlayerName: string;
  } | null>(null);

  // Knockout report state
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    id: number;
    name: string;
  } | null>(null);

  // Track locally reported players for optimistic UI updates
  const [localPendingReports, setLocalPendingReports] = useState<Set<number>>(new Set());

  // Clean up local pending reports when server data confirms them
  useEffect(() => {
    if (!players || localPendingReports.size === 0) return;

    // Remove player IDs from local state if they now have pending status from server
    const confirmedIds = new Set<number>();
    players.forEach((p) => {
      if (localPendingReports.has(p.id) && p.ko_report_status === 'pending') {
        confirmedIds.add(p.id);
      }
    });

    if (confirmedIds.size > 0) {
      setLocalPendingReports((prev) => {
        const newSet = new Set(prev);
        confirmedIds.forEach((id) => newSet.delete(id));
        return newSet;
      });
    }
  }, [players, localPendingReports]);

  // Check if user can claim hitman (logged in and is in tournament, or is admin)
  const canClaimHitman = useMemo(() => {
    const userUid = session?.user?.uid;
    if (!userUid) return false;
    if (!players) return false;
    const isInTournament = players.some((p) => p.uid === userUid);
    // Allow admins to claim for testing/on behalf of players
    const isAdmin = userUid.includes('admin');
    return isInTournament || isAdmin;
  }, [session, players]);

  // Check if user can report knockouts (logged in and is in tournament)
  const canReportKnockout = useMemo(() => {
    const userUid = session?.user?.uid;
    if (!userUid) return false;
    if (!players) return false;
    const isInTournament = players.some((p) => p.uid === userUid);
    return isInTournament;
  }, [session, players]);

  const userName = useMemo(() => {
    if (!session?.user) return null;
    // Find the player in this tournament to get their name/nickname
    const userPlayer = players?.find((p) => p.uid === session.user.uid);
    if (userPlayer) {
      return userPlayer.nickname || userPlayer.name;
    }
    return session.user.nickname || session.user.name || null;
  }, [session, players]);

  const handleClaimHitman = useCallback(
    (knockoutPlayerId: number, eliminatedPlayerName: string) => {
      setClaimTarget({ knockoutPlayerId, eliminatedPlayerName });
      setClaimModalOpen(true);
    },
    [],
  );

  const handleReportKnockout = useCallback(
    (player: Player) => {
      if (!canReportKnockout) return;
      setReportTarget({
        id: player.id,
        name: player.nickname || player.name,
      });
      setReportModalOpen(true);
    },
    [canReportKnockout],
  );

  const submitHitmanClaim = useCallback(async () => {
    if (!claimTarget) return;

    const response = await fetch(
      `/api/tournament-drafts/${tournamentId}/hitman-claim`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ knockout_player_id: claimTarget.knockoutPlayerId }),
      },
    );

    if (!response.ok) {
      const data = await response.json();
      throw new Error(data.error || "Failed to submit claim");
    }

    // Refresh the feed to show updated claim status
    await refresh();
  }, [claimTarget, tournamentId, refresh]);

  const submitKnockoutReport = useCallback(
    async (hitmanPlayerId: number) => {
      if (!reportTarget) return;

      const response = await fetch(
        `/api/tournament-drafts/${tournamentId}/knockout-report`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            victim_player_id: reportTarget.id,
            hitman_player_id: hitmanPlayerId,
          }),
        },
      );

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Failed to submit report");
      }

      // Optimistically add to local pending reports for immediate UI feedback
      setLocalPendingReports((prev) => new Set(prev).add(reportTarget.id));

      // Refresh the feed to show updated status
      await refresh();
    },
    [reportTarget, tournamentId, refresh],
  );

  // Reset to "all" tab if chat is disabled and user was on chat tab
  useEffect(() => {
    if (!allowChat && activeTab === "chat") {
      setActiveTab("all");
    }
  }, [allowChat, activeTab]);

  // Refs for the unified sliding indicator
  const headerContainerRef = useRef<HTMLDivElement>(null);
  const totalPlayersRef = useRef<HTMLButtonElement>(null);
  const remainingRef = useRef<HTMLButtonElement>(null);
  const eliminatedRef = useRef<HTMLButtonElement>(null);
  const feedTabRef = useRef<HTMLButtonElement>(null);
  const chatTabRef = useRef<HTMLButtonElement>(null);
  const tdTabRef = useRef<HTMLButtonElement>(null);

  // State for unified sliding indicator position
  const [indicatorStyle, setIndicatorStyle] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
    color: "cyan" | "green" | "red";
  } | null>(null);

  // Measure and update the unified sliding indicator position
  useLayoutEffect(() => {
    const headerContainer = headerContainerRef.current;
    if (!headerContainer) return;

    // Determine which ref to measure based on active tab
    let targetRef: React.RefObject<HTMLButtonElement | null>;
    let color: "cyan" | "green" | "red";

    if (activeTab === "allPlayers") {
      targetRef = totalPlayersRef;
      color = "cyan";
    } else if (activeTab === "players") {
      targetRef = remainingRef;
      color = "green";
    } else if (activeTab === "eliminated") {
      targetRef = eliminatedRef;
      color = "red";
    } else if (activeTab === "all") {
      targetRef = feedTabRef;
      color = "cyan";
    } else if (activeTab === "chat") {
      targetRef = chatTabRef;
      color = "cyan";
    } else if (activeTab === "td") {
      targetRef = tdTabRef;
      color = "cyan";
    } else {
      setIndicatorStyle(null);
      return;
    }

    const targetButton = targetRef.current;
    if (!targetButton) return;

    // Get positions relative to the header container
    const containerRect = headerContainer.getBoundingClientRect();
    const buttonRect = targetButton.getBoundingClientRect();

    setIndicatorStyle({
      top: buttonRect.top - containerRect.top,
      left: buttonRect.left - containerRect.left,
      width: buttonRect.width,
      height: buttonRect.height,
      color,
    });
  }, [activeTab, players]);

  // Filter items based on active tab (for mobile view)
  const filteredItems = useMemo(() => {
    if (activeTab === "td") {
      // Include both TD messages and photos in the TD tab
      return items.filter(
        (item) => item.item_type === "td_message" || item.item_type === "photo",
      );
    }
    if (activeTab === "chat") {
      return items.filter((item) => item.item_type === "message");
    }
    return items;
  }, [items, activeTab]);

  // TD messages and photos for the middle column on large screens
  const tdMessages = useMemo(() => {
    return items.filter(
      (item) => item.item_type === "td_message" || item.item_type === "photo",
    );
  }, [items]);

  // Checkins and knockouts for the left column on large screens
  const checkinKnockoutItems = useMemo(() => {
    return items.filter(
      (item) =>
        item.item_type === "checkin" ||
        item.item_type === "knockout" ||
        item.item_type === "system",
    );
  }, [items]);

  // Chat messages for the middle column on large screens
  const chatItems = useMemo(() => {
    return items.filter((item) => item.item_type === "message");
  }, [items]);

  // Chat messages with two-tier sorting for large screen view:
  // 1. New posts (< 3 min) pinned at top, sorted by recency
  // 2. Older posts below, sorted by total reactions
  const chatItemsSortedByReactions = useMemo(() => {
    const now = Date.now();
    const newPostThresholdMs = 3 * 60 * 1000; // 3 minutes

    const newPosts: typeof chatItems = [];
    const olderPosts: typeof chatItems = [];

    chatItems.forEach((item) => {
      const itemAge = now - new Date(item.created_at).getTime();
      if (itemAge < newPostThresholdMs) {
        newPosts.push(item);
      } else {
        olderPosts.push(item);
      }
    });

    // New posts: sorted by recency (newest first)
    newPosts.sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );

    // Older posts: sorted by total reactions (most reactions first)
    olderPosts.sort((a, b) => {
      const aTotals = a.reactions?.totals || {
        heart: 0,
        diamond: 0,
        club: 0,
        spade: 0,
      };
      const bTotals = b.reactions?.totals || {
        heart: 0,
        diamond: 0,
        club: 0,
        spade: 0,
      };
      const aTotal =
        aTotals.heart + aTotals.diamond + aTotals.club + aTotals.spade;
      const bTotal =
        bTotals.heart + bTotals.diamond + bTotals.club + bTotals.spade;
      return bTotal - aTotal;
    });

    return [...newPosts, ...olderPosts];
  }, [chatItems]);

  // Count TD messages and photos for the tab badge
  const tdMessageCount = useMemo(() => {
    return items.filter(
      (item) => item.item_type === "td_message" || item.item_type === "photo",
    ).length;
  }, [items]);

  // Count chat messages for the tab badge
  const chatMessageCount = useMemo(() => {
    return items.filter((item) => item.item_type === "message").length;
  }, [items]);

  // Active (remaining) players for the Players tab
  // Apply local pending reports for optimistic UI updates
  const activePlayers = useMemo(() => {
    if (!players) return [];
    return players
      .filter((p) => p.is_active)
      .map((p) => {
        // If player is in local pending reports, show pending status
        if (localPendingReports.has(p.id) && p.ko_report_status !== 'pending') {
          return { ...p, ko_report_status: 'pending' as const };
        }
        return p;
      });
  }, [players, localPendingReports]);

  // Eliminated players for the Eliminated tab
  // Sort by eliminated_at (knockedout_at) for consistent ordering with admin screens
  const eliminatedPlayers = useMemo(() => {
    if (!players) return [];
    return players
      .filter((p) => !p.is_active)
      .sort((a, b) => {
        // Sort by elimination time, most recent first
        const timeA = a.eliminated_at ? new Date(a.eliminated_at).getTime() : 0;
        const timeB = b.eliminated_at ? new Date(b.eliminated_at).getTime() : 0;
        if (timeB !== timeA) return timeB - timeA;
        // Tie-breaker: higher id = later knockout
        return b.id - a.id;
      });
  }, [players]);

  // Determine if tournament is over and who won
  const winner = useMemo(() => {
    if (!players || players.length < 2) return null;

    // Tournament is over when exactly one player remains active
    const remainingPlayers = players.filter((p) => p.is_active);
    if (remainingPlayers.length !== 1) return null;

    // Use nickname if available, otherwise use name
    const winnerPlayer = remainingPlayers[0];
    return winnerPlayer.nickname || winnerPlayer.name;
  }, [players]);

  // Track scroll position to auto-scroll for new items
  const handleScroll = () => {
    if (feedContainerRef.current) {
      isAtTopRef.current = feedContainerRef.current.scrollTop < 50;
    }
  };

  // Auto-scroll to top when new items arrive (if user is near top)
  useEffect(() => {
    if (isAtTopRef.current && feedContainerRef.current) {
      feedContainerRef.current.scrollTop = 0;
    }
  }, [items.length]);

  // Infinite scroll - load more when reaching bottom
  const handleLoadMore = () => {
    if (feedContainerRef.current) {
      const { scrollTop, scrollHeight, clientHeight } =
        feedContainerRef.current;
      if (
        scrollHeight - scrollTop - clientHeight < 100 &&
        hasMore &&
        !loadingMore
      ) {
        loadMore();
      }
    }
  };

  return (
    <div className="@container bg-gray-900/80 backdrop-blur-sm rounded-lg border border-cyan-500/30 shadow-[0_0_20px_rgba(6,182,212,0.15)]">
      {/* Combined Header - Player Stats + Tabs (hidden on large screens) */}
      <div className="@[900px]:hidden sticky top-0 z-20 bg-gray-900/95 backdrop-blur-sm border-b border-cyan-500/20">
        <div
          ref={headerContainerRef}
          className="relative"
        >
          {/* Unified Sliding indicator */}
          {indicatorStyle && (
            <div
              className={`absolute rounded border pointer-events-none ${
                indicatorStyle.color === "cyan"
                  ? "bg-cyan-500/20 border-cyan-500/40"
                  : indicatorStyle.color === "green"
                    ? "bg-green-500/20 border-green-500/40"
                    : "bg-red-500/20 border-red-500/40"
              }`}
              style={{
                top: indicatorStyle.top,
                left: indicatorStyle.left,
                width: indicatorStyle.width,
                height: indicatorStyle.height,
                transition: "all 400ms cubic-bezier(0.4, 0, 0.2, 1)",
              }}
            />
          )}

          {/* Player Stats Row */}
          {players && (
            <div className="flex items-center justify-between px-3 py-2">
              {/* Total Players - clickable */}
              <button
                ref={totalPlayersRef}
                onClick={() => setActiveTab("allPlayers")}
                className="flex flex-col items-center px-3 py-1 rounded transition-colors hover:bg-gray-800/50 relative z-10"
              >
                <span
                  className={`text-lg font-bold transition-colors duration-300 ${activeTab === "allPlayers" ? "text-cyan-300" : "text-cyan-400"}`}
                >
                  {totalPlayers || players.length}
                </span>
                <span
                  className={`text-xs transition-colors duration-300 ${activeTab === "allPlayers" ? "text-cyan-300" : "text-gray-400"}`}
                >
                  Total Players
                </span>
              </button>
              {/* Remaining - clickable */}
              <button
                ref={remainingRef}
                onClick={() => setActiveTab("players")}
                className="flex flex-col items-center px-3 py-1 rounded transition-colors hover:bg-gray-800/50 relative z-10"
              >
                <span
                  className={`text-lg font-bold transition-colors duration-300 ${activeTab === "players" ? "text-green-300" : "text-green-400"}`}
                >
                  {activePlayers.length}
                </span>
                <span
                  className={`text-xs transition-colors duration-300 ${activeTab === "players" ? "text-green-300" : "text-gray-400"}`}
                >
                  Remaining
                </span>
              </button>
              {/* Eliminated - clickable */}
              <button
                ref={eliminatedRef}
                onClick={() => setActiveTab("eliminated")}
                className="flex flex-col items-center px-3 py-1 rounded transition-colors hover:bg-gray-800/50 relative z-10"
              >
                <span
                  className={`text-lg font-bold transition-colors duration-300 ${activeTab === "eliminated" ? "text-red-300" : "text-red-400"}`}
                >
                  {eliminatedPlayers.length}
                </span>
                <span
                  className={`text-xs transition-colors duration-300 ${activeTab === "eliminated" ? "text-red-300" : "text-gray-400"}`}
                >
                  Eliminated
                </span>
              </button>
            </div>
          )}

          {/* Feed Tabs Row */}
          <div className="flex items-center justify-between px-2 py-2">
            <div className="flex gap-1 min-w-0 flex-1">
              <button
                ref={feedTabRef}
                onClick={() => setActiveTab("all")}
                className={`px-2 py-1.5 text-xs font-medium transition-colors duration-300 shrink-0 relative z-10 border border-transparent rounded ${
                  activeTab === "all"
                    ? "text-cyan-300"
                    : "text-gray-400 hover:text-gray-300 hover:border-gray-600"
                }`}
              >
                Feed
              </button>
              {allowChat && (
                <button
                  ref={chatTabRef}
                  onClick={() => setActiveTab("chat")}
                  className={`px-2 py-1.5 text-xs font-medium transition-colors duration-300 flex items-center gap-1 shrink-0 relative z-10 border border-transparent rounded ${
                    activeTab === "chat"
                      ? "text-cyan-300"
                      : "text-gray-400 hover:text-gray-300 hover:border-gray-600"
                  }`}
                >
                  <MessageCircle className="h-4 w-4" />
                  {chatMessageCount > 0 && (
                    <span
                      className={`text-xs px-1 py-0.5 rounded-full transition-colors duration-300 ${
                        activeTab === "chat" ? "bg-cyan-500/30" : "bg-gray-700"
                      }`}
                    >
                      {chatMessageCount}
                    </span>
                  )}
                </button>
              )}
              <button
                ref={tdTabRef}
                onClick={() => setActiveTab("td")}
                className={`px-2 py-1.5 text-xs font-medium transition-colors duration-300 flex items-center gap-1 shrink-0 relative z-10 border border-transparent rounded ${
                  activeTab === "td"
                    ? "text-cyan-300"
                    : "text-gray-400 hover:text-gray-300 hover:border-gray-600"
                }`}
              >
                <Megaphone className="h-4 w-4" />
                {tdMessageCount > 0 && (
                  <span
                    className={`text-xs px-1 py-0.5 rounded-full transition-colors duration-300 ${
                      activeTab === "td" ? "bg-cyan-500/30" : "bg-gray-700"
                    }`}
                  >
                    {tdMessageCount}
                  </span>
                )}
              </button>
            </div>
            <button
              onClick={refresh}
              disabled={loading}
              className="p-1.5 text-gray-400 hover:text-cyan-400 hover:bg-gray-800 rounded transition-colors disabled:opacity-50"
              title="Refresh feed"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Message Input + Reaction Balance */}
      {showInput && (
        <div className="border-b border-cyan-500/20">
          {allowChat ? (
            <>
              <FeedInput
                onSubmit={postMessage}
                posting={posting}
                canPost={canPost}
              />
              {canPost && reactionBalance && (
                <div className="border-t border-gray-800/50">
                  <ReactionBalance balance={reactionBalance} />
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {/* Mobile Feed Content - single column with tabs */}
      <div
        ref={feedContainerRef}
        onScroll={() => {
          handleScroll();
          handleLoadMore();
        }}
        className="@[900px]:hidden overflow-y-auto scrollbar-styled"
        style={{ maxHeight }}
      >
        {/* Loading State */}
        {loading && (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-8 w-8 text-cyan-500 animate-spin" />
          </div>
        )}

        {/* Error State */}
        {error && !loading && (
          <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
            <AlertCircle className="h-8 w-8 text-red-400 mb-2" />
            <p className="text-red-400 text-sm">{error}</p>
            <button
              onClick={refresh}
              className="mt-3 text-xs text-cyan-400 hover:text-cyan-300 underline"
            >
              Try again
            </button>
          </div>
        )}

        {/* Players Tab Content */}
        {activeTab === "players" && (
          <div style={{ minHeight: maxHeight }}>
            <div className="px-3 py-2 border-b border-cyan-500/20 bg-cyan-500/10">
              <span className="text-sm font-medium text-cyan-300">
                Active Players
              </span>
              {canReportKnockout && (
                <span className="text-xs text-gray-500 ml-2">
                  (tap to report knockout)
                </span>
              )}
            </div>
            <PlayersGrid
              players={activePlayers}
              variant="active"
              onPlayerClick={canReportKnockout ? handleReportKnockout : undefined}
            />
          </div>
        )}

        {/* Eliminated Tab Content */}
        {activeTab === "eliminated" && (
          <div style={{ minHeight: maxHeight }}>
            <div className="px-3 py-2 border-b border-red-500/20 bg-red-500/10">
              <span className="text-sm font-medium text-red-300">
                Eliminated Players
              </span>
            </div>
            <PlayersGrid
              players={eliminatedPlayers}
              variant="eliminated"
              totalPlayers={totalPlayers || players?.length}
            />
          </div>
        )}

        {/* All Players Tab Content */}
        {activeTab === "allPlayers" && (
          <div style={{ minHeight: maxHeight }}>
            {/* Remaining Players Section */}
            <div className="px-3 py-2 border-b border-green-500/20 bg-green-500/10">
              <span className="text-sm font-medium text-green-300">
                Remaining ({activePlayers.length})
              </span>
              {canReportKnockout && (
                <span className="text-xs text-gray-500 ml-2">
                  (tap to report knockout)
                </span>
              )}
            </div>
            <PlayersGrid
              players={activePlayers}
              variant="active"
              onPlayerClick={canReportKnockout ? handleReportKnockout : undefined}
            />

            {/* Eliminated Players Section */}
            <div className="px-3 py-2 border-b border-red-500/20 bg-red-500/10 mt-2">
              <span className="text-sm font-medium text-red-300">
                Eliminated ({eliminatedPlayers.length})
              </span>
            </div>
            <PlayersGrid
              players={eliminatedPlayers}
              variant="eliminated"
              totalPlayers={totalPlayers || players?.length}
            />
          </div>
        )}

        {/* TD Tab Content */}
        {activeTab === "td" && (
          <div style={{ minHeight: maxHeight }}>
            <div className="px-3 py-2 border-b border-amber-500/20 bg-amber-500/10">
              <span className="text-sm font-medium text-amber-300">
                TD Messages
              </span>
            </div>
            {!loading && !error && filteredItems.length === 0 && (
              <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
                <Megaphone className="h-10 w-10 text-gray-600 mb-3" />
                <p className="text-gray-500 text-sm">No TD messages yet</p>
                <p className="text-gray-600 text-xs mt-1">
                  Messages from the Tournament Director will appear here
                </p>
              </div>
            )}
            {!loading && !error && filteredItems.length > 0 && (
              <div className="divide-y divide-gray-800/50">
                {filteredItems.map((item) => (
                  <FeedItem
                    key={item.id}
                    item={item}
                    onDelete={
                      isAdmin ? (itemId) => deleteItem(itemId) : undefined
                    }
                    totalPlayers={totalPlayers}
                    startPoints={startPoints}
                    onReact={handleReact}
                    reactionBalance={reactionBalance}
                    canReact={canPost}
                    tournamentId={tournamentId}
                    canClaimHitman={canClaimHitman}
                    userUid={session?.user?.uid}
                    userName={userName}
                    onClaimHitman={handleClaimHitman}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Empty State for non-TD/non-player tabs */}
        {activeTab !== "players" &&
          activeTab !== "eliminated" &&
          activeTab !== "allPlayers" &&
          activeTab !== "td" &&
          !loading &&
          !error &&
          filteredItems.length === 0 && (
            <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
              {activeTab === "chat" ? (
                <>
                  <MessageCircle className="h-10 w-10 text-gray-600 mb-3" />
                  <p className="text-gray-500 text-sm">No chat messages yet</p>
                  <p className="text-gray-600 text-xs mt-1">
                    Player messages will appear here
                  </p>
                </>
              ) : (
                <>
                  <MessageSquare className="h-10 w-10 text-gray-600 mb-3" />
                  <p className="text-gray-500 text-sm">No activity yet</p>
                  <p className="text-gray-600 text-xs mt-1">
                    Knockouts and messages will appear here
                  </p>
                </>
              )}
            </div>
          )}

        {/* Victory Announcement */}
        {winner && activeTab === "all" && (
          <div className="p-4 bg-gradient-to-r from-yellow-500/20 via-amber-500/20 to-yellow-500/20 border-b border-yellow-500/30">
            <div className="flex items-center justify-center gap-3">
              <Trophy className="h-6 w-6 text-yellow-400" />
              <div className="text-center">
                <span className="text-yellow-300 font-bold text-lg">
                  {winner}
                </span>
                <span className="text-yellow-200/80 text-lg">
                  {" "}
                  wins the tournament!
                </span>
              </div>
              <Trophy className="h-6 w-6 text-yellow-400" />
            </div>
          </div>
        )}

        {/* Feed Items */}
        {activeTab !== "players" &&
          activeTab !== "eliminated" &&
          activeTab !== "allPlayers" &&
          activeTab !== "td" &&
          !loading &&
          !error &&
          filteredItems.length > 0 && (
            <div className="divide-y divide-gray-800/50">
              {filteredItems.map((item) => (
                <FeedItem
                  key={item.id}
                  item={item}
                  onDelete={
                    isAdmin ? (itemId) => deleteItem(itemId) : undefined
                  }
                  totalPlayers={totalPlayers}
                  startPoints={startPoints}
                  onReact={handleReact}
                  reactionBalance={reactionBalance}
                  canReact={canPost}
                  tournamentId={tournamentId}
                  canClaimHitman={canClaimHitman}
                  userUid={session?.user?.uid}
                  userName={userName}
                  onClaimHitman={handleClaimHitman}
                />
              ))}
            </div>
          )}

        {/* Load More Indicator */}
        {activeTab !== "players" &&
          activeTab !== "eliminated" &&
          activeTab !== "allPlayers" &&
          activeTab !== "td" &&
          loadingMore && (
            <div className="flex items-center justify-center py-4">
              <Loader2 className="h-5 w-5 text-cyan-500 animate-spin" />
            </div>
          )}

        {/* End of Feed */}
        {activeTab !== "players" &&
          activeTab !== "eliminated" &&
          activeTab !== "allPlayers" &&
          activeTab !== "td" &&
          !loading &&
          !loadingMore &&
          !hasMore &&
          filteredItems.length > 0 && (
            <div className="text-center py-4 text-gray-600 text-xs">
              — End of feed —
            </div>
          )}
      </div>

      {/* Desktop Feed Content - three column layout (1300px+) */}
      <div
        className="hidden @[900px]:flex"
        style={{ maxHeight }}
      >
        {/* Left Column - Checkins/Knockouts */}
        <div className="flex-1 overflow-y-auto scrollbar-styled border-r border-cyan-500/20 flex flex-col">
          {/* Column Header */}
          <div className="px-3 py-2 border-b border-cyan-500/20 bg-cyan-500/10">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-cyan-400" />
              <span className="text-sm font-medium text-cyan-300">
                Checkins / Knockouts
              </span>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto scrollbar-styled">
            {/* Loading State */}
            {loading && (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="h-8 w-8 text-cyan-500 animate-spin" />
              </div>
            )}

            {/* Error State */}
            {error && !loading && (
              <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
                <AlertCircle className="h-8 w-8 text-red-400 mb-2" />
                <p className="text-red-400 text-sm">{error}</p>
                <button
                  onClick={refresh}
                  className="mt-3 text-xs text-cyan-400 hover:text-cyan-300 underline"
                >
                  Try again
                </button>
              </div>
            )}

            {/* Victory Announcement */}
            {winner && !loading && !error && (
              <div className="p-4 bg-gradient-to-r from-yellow-500/20 via-amber-500/20 to-yellow-500/20 border-b border-yellow-500/30">
                <div className="flex items-center justify-center gap-3">
                  <Trophy className="h-6 w-6 text-yellow-400" />
                  <div className="text-center">
                    <span className="text-yellow-300 font-bold text-lg">
                      {winner}
                    </span>
                    <span className="text-yellow-200/80 text-lg">
                      {" "}
                      wins the tournament!
                    </span>
                  </div>
                  <Trophy className="h-6 w-6 text-yellow-400" />
                </div>
              </div>
            )}

            {/* Empty State */}
            {!loading && !error && checkinKnockoutItems.length === 0 && (
              <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
                <Trophy className="h-10 w-10 text-gray-600 mb-3" />
                <p className="text-gray-500 text-sm">No activity yet</p>
                <p className="text-gray-600 text-xs mt-1">
                  Checkins and knockouts will appear here
                </p>
              </div>
            )}

            {/* Feed Items */}
            {!loading && !error && checkinKnockoutItems.length > 0 && (
              <div className="divide-y divide-gray-800/50">
                {checkinKnockoutItems.map((item) => (
                  <FeedItem
                    key={item.id}
                    item={item}
                    onDelete={
                      isAdmin ? (itemId) => deleteItem(itemId) : undefined
                    }
                    totalPlayers={totalPlayers}
                    startPoints={startPoints}
                    onReact={handleReact}
                    reactionBalance={reactionBalance}
                    canReact={canPost}
                    tournamentId={tournamentId}
                    canClaimHitman={canClaimHitman}
                    userUid={session?.user?.uid}
                    userName={userName}
                    onClaimHitman={handleClaimHitman}
                  />
                ))}
              </div>
            )}

            {/* Load More Indicator */}
            {loadingMore && (
              <div className="flex items-center justify-center py-4">
                <Loader2 className="h-5 w-5 text-cyan-500 animate-spin" />
              </div>
            )}
          </div>
        </div>

        {/* Middle Column - TD Messages */}
        <div className="flex-1 overflow-y-auto scrollbar-styled border-r border-cyan-500/20 flex flex-col bg-gray-900/40">
          {/* TD Column Header */}
          <div className="px-3 py-2 border-b border-cyan-500/20 bg-amber-500/10">
            <div className="flex items-center gap-2">
              <Megaphone className="h-4 w-4 text-amber-400" />
              <span className="text-sm font-medium text-amber-300">
                TD Messages
              </span>
              {tdMessageCount > 0 && (
                <span className="text-xs px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                  {tdMessageCount}
                </span>
              )}
            </div>
          </div>

          {/* TD Messages Content */}
          <div className="flex-1 overflow-y-auto scrollbar-styled">
            {/* Loading State */}
            {loading && (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-6 w-6 text-cyan-500 animate-spin" />
              </div>
            )}

            {/* Empty State */}
            {!loading && !error && tdMessages.length === 0 && (
              <div className="flex flex-col items-center justify-center py-8 px-4 text-center">
                <Megaphone className="h-8 w-8 text-gray-600 mb-2" />
                <p className="text-gray-500 text-xs">No TD messages yet</p>
              </div>
            )}

            {/* TD Feed Items */}
            {!loading && !error && tdMessages.length > 0 && (
              <div className="divide-y divide-gray-800/50">
                {tdMessages.map((item) => (
                  <FeedItem
                    key={item.id}
                    item={item}
                    onDelete={
                      isAdmin ? (itemId) => deleteItem(itemId) : undefined
                    }
                    totalPlayers={totalPlayers}
                    startPoints={startPoints}
                    onReact={handleReact}
                    reactionBalance={reactionBalance}
                    canReact={canPost}
                    tournamentId={tournamentId}
                    canClaimHitman={canClaimHitman}
                    userUid={session?.user?.uid}
                    userName={userName}
                    onClaimHitman={handleClaimHitman}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Column - Chat Messages (only shown when chat is allowed) */}
        {allowChat && (
          <div className="flex-1 flex-shrink-0 flex flex-col">
            {/* Column Header */}
            <div className="px-3 py-2 border-b border-cyan-500/20 bg-purple-500/10">
              <div className="flex items-center gap-2">
                <MessageCircle className="h-4 w-4 text-purple-400" />
                <span className="text-sm font-medium text-purple-300">
                  Chat
                </span>
                {chatMessageCount > 0 && (
                  <span className="text-xs px-1.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300">
                    {chatMessageCount}
                  </span>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto scrollbar-styled">
              {/* Loading State */}
              {loading && (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-8 w-8 text-cyan-500 animate-spin" />
                </div>
              )}

              {/* Empty State */}
              {!loading &&
                !error &&
                chatItemsSortedByReactions.length === 0 && (
                  <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
                    <MessageCircle className="h-10 w-10 text-gray-600 mb-3" />
                    <p className="text-gray-500 text-sm">
                      No chat messages yet
                    </p>
                    <p className="text-gray-600 text-xs mt-1">
                      Player messages will appear here
                    </p>
                  </div>
                )}

              {/* Feed Items - sorted by reaction count */}
              {!loading && !error && chatItemsSortedByReactions.length > 0 && (
                <div className="divide-y divide-gray-800/50">
                  {chatItemsSortedByReactions.map((item) => {
                    const isNew =
                      Date.now() - new Date(item.created_at).getTime() <
                      3 * 60 * 1000;
                    return (
                      <div
                        key={item.id}
                        className={
                          isNew ? "border-l-2 border-l-emerald-400" : ""
                        }
                      >
                        <FeedItem
                          item={item}
                          onDelete={
                            isAdmin ? (itemId) => deleteItem(itemId) : undefined
                          }
                          totalPlayers={totalPlayers}
                          startPoints={startPoints}
                          onReact={handleReact}
                          reactionBalance={reactionBalance}
                          canReact={canPost}
                          tournamentId={tournamentId}
                          canClaimHitman={canClaimHitman}
                          userUid={session?.user?.uid}
                          userName={userName}
                          onClaimHitman={handleClaimHitman}
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Load More Indicator */}
              {loadingMore && (
                <div className="flex items-center justify-center py-4">
                  <Loader2 className="h-5 w-5 text-cyan-500 animate-spin" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Hitman Claim Modal */}
      {claimTarget && (
        <HitmanClaimModal
          isOpen={claimModalOpen}
          onClose={() => {
            setClaimModalOpen(false);
            setClaimTarget(null);
          }}
          eliminatedPlayerName={claimTarget.eliminatedPlayerName}
          claimerName={userName || "You"}
          onConfirm={submitHitmanClaim}
        />
      )}

      {/* Knockout Report Modal */}
      {reportTarget && (
        <KnockoutReportModal
          isOpen={reportModalOpen}
          onClose={() => {
            setReportModalOpen(false);
            setReportTarget(null);
          }}
          victimPlayer={reportTarget}
          remainingPlayers={activePlayers}
          currentUserUid={session?.user?.uid}
          onConfirm={submitKnockoutReport}
        />
      )}
    </div>
  );
}
