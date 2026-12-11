// app/l/[leagueSlug]/admin/(fullscreen)/tournament-entry/components/PlayerTriggerBadges.tsx

"use client";

import React from "react";
import { Zap } from "lucide-react";

interface TriggerAssignment {
  id: number;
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

interface PlayerTriggerBadgesProps {
  assignments: TriggerAssignment[];
  compact?: boolean;
  onClick?: () => void;
}

export function PlayerTriggerBadges({
  assignments,
  compact = false,
  onClick,
}: PlayerTriggerBadgesProps) {
  if (assignments.length === 0) return null;

  const totalPoints = assignments.reduce((sum, a) => sum + a.totalPoints, 0);

  if (compact) {
    // Compact mode: show a single badge with total points
    return (
      <button
        onClick={onClick}
        className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-yellow-100 text-yellow-800 text-xs rounded hover:bg-yellow-200 transition-colors"
        title={`${assignments.length} trigger(s) = +${totalPoints} pts`}
      >
        <Zap size={10} className="text-yellow-600" />
        <span className="font-mono">+{totalPoints}</span>
      </button>
    );
  }

  // Full mode: show individual badges
  return (
    <div className="flex flex-wrap gap-1">
      {assignments.map((assignment) => (
        <button
          key={assignment.id}
          onClick={onClick}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-yellow-100 text-yellow-800 text-xs rounded hover:bg-yellow-200 transition-colors"
          title={`${assignment.triggerType.name}: ${assignment.quantity} x ${assignment.triggerType.points} = +${assignment.totalPoints} pts`}
        >
          {assignment.triggerType.icon ? (
            <span>{assignment.triggerType.icon}</span>
          ) : (
            <Zap size={10} className="text-yellow-600" />
          )}
          <span>
            {assignment.triggerType.name}
            {assignment.quantity > 1 && ` x${assignment.quantity}`}
          </span>
        </button>
      ))}
    </div>
  );
}
