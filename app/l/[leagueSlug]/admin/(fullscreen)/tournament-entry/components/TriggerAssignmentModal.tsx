// app/l/[leagueSlug]/admin/(fullscreen)/tournament-entry/components/TriggerAssignmentModal.tsx

"use client";

import React, { useState, useEffect, useCallback } from "react";
import { X, Plus, Minus, Zap, Loader2 } from "lucide-react";
import { useSession } from "next-auth/react";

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

interface TriggerAssignmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  draftId: number;
  player: {
    id: number;
    player_name: string;
    player_nickname?: string | null;
  };
  onAssignmentChange?: () => void;
}

export function TriggerAssignmentModal({
  isOpen,
  onClose,
  draftId,
  player,
  onAssignmentChange,
}: TriggerAssignmentModalProps) {
  const { data: session } = useSession();
  const leagueSlug = session?.user?.leagueSlug;

  const [triggerTypes, setTriggerTypes] = useState<TriggerType[]>([]);
  const [assignments, setAssignments] = useState<TriggerAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Fetch trigger types and existing assignments
  const fetchData = useCallback(async () => {
    if (!leagueSlug || !draftId) return;

    setLoading(true);
    setError(null);

    try {
      // Fetch trigger types and assignments in parallel
      const [typesRes, assignmentsRes] = await Promise.all([
        fetch(`/api/${leagueSlug}/admin/bonus-triggers`),
        fetch(`/api/tournament-drafts/${draftId}/triggers`),
      ]);

      if (!typesRes.ok) {
        throw new Error("Failed to fetch trigger types");
      }
      if (!assignmentsRes.ok) {
        throw new Error("Failed to fetch assignments");
      }

      const typesData = await typesRes.json();
      const assignmentsData = await assignmentsRes.json();

      setTriggerTypes(typesData.triggers || []);

      // Filter assignments for this player
      const playerAssignments = (assignmentsData.assignments || []).filter(
        (a: TriggerAssignment) => a.draftPlayerId === player.id
      );
      setAssignments(playerAssignments);
    } catch (err) {
      console.error("Error fetching trigger data:", err);
      setError(err instanceof Error ? err.message : "Failed to load data");
    } finally {
      setLoading(false);
    }
  }, [leagueSlug, draftId, player.id]);

  useEffect(() => {
    if (isOpen) {
      fetchData();
    }
  }, [isOpen, fetchData]);

  // Get the current quantity for a trigger type
  const getQuantity = (triggerTypeId: number): number => {
    const assignment = assignments.find(
      (a) => a.triggerTypeId === triggerTypeId
    );
    return assignment?.quantity || 0;
  };

  // Get the assignment ID for a trigger type
  const getAssignmentId = (triggerTypeId: number): number | null => {
    const assignment = assignments.find(
      (a) => a.triggerTypeId === triggerTypeId
    );
    return assignment?.id || null;
  };

  // Assign or update a trigger
  const handleAssign = async (triggerTypeId: number, delta: number) => {
    const currentQuantity = getQuantity(triggerTypeId);
    const newQuantity = Math.max(0, currentQuantity + delta);
    const assignmentId = getAssignmentId(triggerTypeId);

    setSaving(triggerTypeId);
    setError(null);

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

        if (!res.ok) {
          throw new Error("Failed to update assignment");
        }

        const data = await res.json();

        if (data.deleted) {
          // Assignment was deleted (quantity set to 0)
          setAssignments((prev) =>
            prev.filter((a) => a.id !== assignmentId)
          );
        } else {
          // Update assignment
          setAssignments((prev) =>
            prev.map((a) =>
              a.id === assignmentId ? data.assignment : a
            )
          );
        }
      } else if (newQuantity > 0) {
        // Create new assignment
        const res = await fetch(
          `/api/tournament-drafts/${draftId}/triggers`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              draftPlayerId: player.id,
              triggerTypeId,
              quantity: newQuantity,
            }),
          }
        );

        if (!res.ok) {
          throw new Error("Failed to create assignment");
        }

        const data = await res.json();
        setAssignments((prev) => [...prev, data.assignment]);
      }

      onAssignmentChange?.();
    } catch (err) {
      console.error("Error updating trigger:", err);
      setError(err instanceof Error ? err.message : "Failed to update");
    } finally {
      setSaving(null);
    }
  };

  // Calculate total trigger points for this player
  const totalTriggerPoints = assignments.reduce(
    (sum, a) => sum + a.totalPoints,
    0
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-md mx-4 max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              Assign Bonus
            </h2>
            <p className="text-sm text-gray-600">
              {player.player_nickname || player.player_name}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1 text-gray-400 hover:text-gray-600 rounded"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
            </div>
          ) : error ? (
            <div className="text-center py-8">
              <p className="text-red-600 mb-2">{error}</p>
              <button
                onClick={fetchData}
                className="text-sm text-blue-600 hover:underline"
              >
                Try again
              </button>
            </div>
          ) : triggerTypes.length === 0 ? (
            <div className="text-center py-8 text-gray-500">
              <Zap className="h-8 w-8 mx-auto mb-2 opacity-50" />
              <p>No bonus triggers defined</p>
              <p className="text-sm mt-1">
                Set up triggers in Admin &rarr; Bonus Triggers
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {triggerTypes.map((trigger) => {
                const quantity = getQuantity(trigger.id);
                const isSaving = saving === trigger.id;

                return (
                  <div
                    key={trigger.id}
                    className={`flex items-center justify-between p-3 rounded-lg border ${
                      quantity > 0
                        ? "bg-yellow-50 border-yellow-200"
                        : "bg-gray-50 border-gray-200"
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        {trigger.icon ? (
                          <span className="text-lg">{trigger.icon}</span>
                        ) : (
                          <Zap
                            size={16}
                            className="text-yellow-600 flex-shrink-0"
                          />
                        )}
                        <span className="font-medium text-gray-900 truncate">
                          {trigger.name}
                        </span>
                      </div>
                      <div className="text-sm text-gray-600 mt-0.5">
                        <div>+{trigger.points} pts each</div>
                        {trigger.description && (
                          <div className="text-gray-400 text-xs mt-0.5">
                            {trigger.description}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 ml-3">
                      <button
                        onClick={() => handleAssign(trigger.id, -1)}
                        disabled={isSaving || quantity === 0}
                        className={`p-1.5 rounded ${
                          quantity === 0
                            ? "text-gray-300 cursor-not-allowed"
                            : "text-gray-600 hover:bg-gray-200"
                        }`}
                      >
                        <Minus size={16} />
                      </button>

                      <div className="w-8 text-center">
                        {isSaving ? (
                          <Loader2
                            size={16}
                            className="animate-spin mx-auto text-gray-400"
                          />
                        ) : (
                          <span
                            className={`font-mono font-medium ${
                              quantity > 0 ? "text-yellow-700" : "text-gray-400"
                            }`}
                          >
                            {quantity}
                          </span>
                        )}
                      </div>

                      <button
                        onClick={() => handleAssign(trigger.id, 1)}
                        disabled={isSaving}
                        className="p-1.5 rounded text-gray-600 hover:bg-gray-200"
                      >
                        <Plus size={16} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        {totalTriggerPoints > 0 && (
          <div className="border-t p-4 bg-yellow-50">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-yellow-800">
                Total Bonus Points:
              </span>
              <span className="text-lg font-bold text-yellow-700">
                +{totalTriggerPoints}
              </span>
            </div>
          </div>
        )}

        <div className="border-t p-4">
          <button
            onClick={onClose}
            className="w-full px-4 py-2 bg-gray-800 text-white rounded hover:bg-gray-700 transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
