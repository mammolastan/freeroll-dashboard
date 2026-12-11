// app/l/[leagueSlug]/admin/(fullscreen)/tournament-entry/hooks/useTriggerAssignments.ts

import { useState, useEffect, useCallback } from "react";

export interface TriggerAssignment {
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

interface UseTriggerAssignmentsReturn {
  assignments: TriggerAssignment[];
  loading: boolean;
  error: string | null;
  refetch: () => void;
  getPlayerAssignments: (playerId: number) => TriggerAssignment[];
}

export function useTriggerAssignments(
  draftId: number | null
): UseTriggerAssignmentsReturn {
  const [assignments, setAssignments] = useState<TriggerAssignment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAssignments = useCallback(async () => {
    if (!draftId) {
      setAssignments([]);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`/api/tournament-drafts/${draftId}/triggers`);
      if (!res.ok) {
        throw new Error("Failed to fetch trigger assignments");
      }
      const data = await res.json();
      setAssignments(data.assignments || []);
    } catch (err) {
      console.error("Error fetching trigger assignments:", err);
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setLoading(false);
    }
  }, [draftId]);

  useEffect(() => {
    fetchAssignments();
  }, [fetchAssignments]);

  const getPlayerAssignments = useCallback(
    (playerId: number): TriggerAssignment[] => {
      return assignments.filter((a) => a.draftPlayerId === playerId);
    },
    [assignments]
  );

  return {
    assignments,
    loading,
    error,
    refetch: fetchAssignments,
    getPlayerAssignments,
  };
}
