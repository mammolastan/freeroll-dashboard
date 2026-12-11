// app/admin/tournament-entry/components/PlayerRow.tsx

'use client';

import React from 'react';
import { X, ArrowRightLeft, Zap } from 'lucide-react';
import { toOrdinal } from '@/lib/formatUtils';
import { PlayerTriggerBadges } from './PlayerTriggerBadges';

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
}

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

interface PlayerRowProps {
    player: Player;
    isIntegrated: boolean;
    hitmanSearchValue: string;
    hitmanDropdownVisible: boolean;
    hitmanHighlightedIndex: number;
    hitmanCandidates: Player[];
    calculatedKoPosition: number | null;
    totalPlayers: number;
    onHitmanSearchChange: (value: string) => void;
    onHitmanFocus: () => void;
    onHitmanBlur: () => void;
    onHitmanKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
    onHitmanSelect: (hitmanName: string) => void;
    onCrosshairClick: () => void;
    onMoveKnockout: () => void;
    onRemove: () => void;
    renderPlayerIndicator: (player: Player) => React.ReactNode;
    triggerAssignments?: TriggerAssignment[];
    onTriggerClick?: () => void;
    bonusPointsEnabled?: boolean;
}

export function PlayerRow({
    player,
    isIntegrated,
    hitmanSearchValue,
    hitmanDropdownVisible,
    hitmanHighlightedIndex,
    hitmanCandidates,
    calculatedKoPosition,
    totalPlayers,
    onHitmanSearchChange,
    onHitmanFocus,
    onHitmanBlur,
    onHitmanKeyDown,
    onHitmanSelect,
    onCrosshairClick,
    onMoveKnockout,
    onRemove,
    renderPlayerIndicator,
    triggerAssignments,
    onTriggerClick,
    bonusPointsEnabled = false,
}: PlayerRowProps) {
    // Always include "unknown" option at the start
    const allOptions = [
        {
            id: -1,
            player_name: 'unknown',
            player_uid: null,
            is_new_player: false,
            hitman_name: null,
            ko_position: null,
            placement: null,
            player_nickname: null
        },
        ...hitmanCandidates
    ];

    return (
        <div
            className={`grid grid-cols-1 md:grid-cols-[3fr,1fr,2fr,1fr,1fr] gap-2 p-3 border-b ${calculatedKoPosition !== null
                    ? 'bg-red-50 border-red-100'
                    : 'bg-white'
                }`}
        >
            {/* Player Name Column */}
            <div className="flex items-center gap-2">
                <div className="flex items-center gap-2 flex-1 flex-wrap">
                    <span className="font-medium text-gray-900">
                        {player.player_name} {player.player_nickname ? `(${player.player_nickname})` : ''}
                    </span>
                    {renderPlayerIndicator(player)}
                    {player.is_new_player ? (
                        <span className="px-2 py-1 bg-green-100 text-green-800 text-xs rounded">
                            NEW
                        </span>
                    ) : ''}
                    {/* Trigger Badges */}
                    {bonusPointsEnabled && triggerAssignments && triggerAssignments.length > 0 && (
                        <PlayerTriggerBadges
                            assignments={triggerAssignments}
                            compact={true}
                            onClick={onTriggerClick}
                        />
                    )}
                    {/* Add Trigger Button */}
                    {bonusPointsEnabled && !isIntegrated && onTriggerClick && (!triggerAssignments || triggerAssignments.length === 0) && (
                        <button
                            onClick={onTriggerClick}
                            className="inline-flex items-center gap-0.5 px-1.5 py-1 text-gray-400 hover:text-yellow-600 hover:bg-yellow-50 rounded text-xs transition-colors"
                            title="Assign bonus triggers"
                        >
                            <Zap size={14} />
                        </button>
                    )}
                </div>
            </div>

            {/* Check-in time Column */}
            <div>
                <div>
                    <p className='text-black text-sm'>
                        {player.checked_in_at ? new Date(player.checked_in_at).toLocaleTimeString() : ''}
                    </p>
                </div>
            </div>

            {/* Hitman Input Column */}
            <div className="relative flex">
                {/* Knockout/Clear Button */}
                {!isIntegrated && (
                    <button
                        onClick={onCrosshairClick}
                        className={`ml-2 p-1 rounded-full transition-colors ${calculatedKoPosition !== null
                                ? 'text-green-600 hover:text-green-800 hover:bg-green-50'
                                : 'text-red-600 hover:text-red-800 hover:bg-red-50'
                            }`}
                        title={
                            calculatedKoPosition !== null
                                ? `Clear knockout data for ${player.player_name}${player.hitman_name ? ` (Hitman: ${player.hitman_name})` : ''}, KO#: ${calculatedKoPosition}`
                                : `Knockout ${player.player_name}`
                        }
                    >
                        <svg
                            width="18"
                            height="18"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        >
                            <circle cx="12" cy="12" r="10" />
                            <line x1="12" y1="0" x2="12" y2="8" />
                            <line x1="12" y1="16" x2="12" y2="24" />
                            <line x1="0" y1="12" x2="8" y2="12" />
                            <line x1="16" y1="12" x2="24" y2="12" />
                            <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
                        </svg>
                    </button>
                )}
                <textarea
                    id={`hitman-input-${player.id}`}
                    rows={1}
                    value={hitmanSearchValue}
                    onChange={(e) => onHitmanSearchChange(e.target.value)}
                    onFocus={onHitmanFocus}
                    onBlur={onHitmanBlur}
                    onKeyDown={onHitmanKeyDown}
                    className={`w-full px-2 py-1 border rounded text-black text-sm resize-none overflow-hidden ${isIntegrated ? 'bg-gray-100' : ''
                        }`}
                    placeholder="Enter hitman name or leave as 'unknown'"
                    disabled={isIntegrated}
                />

                {/* Hitman dropdown */}
                {hitmanDropdownVisible && !isIntegrated && (
                    <div className="absolute top-full left-0 right-0 bg-white border border-gray-300 rounded-b-md shadow-lg z-10 max-h-32 overflow-y-auto">
                        {allOptions.map((candidate, index) => (
                            <div
                                key={candidate.id}
                                onClick={() => onHitmanSelect(candidate.player_name)}
                                className={`px-2 py-1 cursor-pointer text-black text-sm ${index === hitmanHighlightedIndex
                                        ? 'bg-blue-200 text-blue-900'
                                        : 'hover:bg-blue-100'
                                    } ${candidate.id === -1 ? 'border-b' : ''}`}
                            >
                                {candidate.id === -1 ? (
                                    <em>unknown hitman</em>
                                ) : (
                                    <>
                                        {candidate.player_nickname || candidate.player_name}
                                        {candidate.player_nickname && (
                                            <span className="text-gray-500 text-xs ml-1">({candidate.player_name})</span>
                                        )}
                                    </>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* KO Position Column */}
            <div className="flex items-center gap-1">
                {calculatedKoPosition !== null ? (
                    <>
                        <span className="px-2 py-1 text-black text-sm font-medium">
                            {toOrdinal(totalPlayers - calculatedKoPosition + 1)} place{' '}
                            <span className="text-gray-500 font-normal whitespace-nowrap">
                                (KO #{calculatedKoPosition})
                            </span>
                        </span>
                        {!isIntegrated && (
                            <button
                                onClick={onMoveKnockout}
                                className="p-1 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                                title={`Move ${player.player_name}'s knockout position`}
                            >
                                <ArrowRightLeft size={14} />
                            </button>
                        )}
                    </>
                ) : (
                    <span className="px-2 py-1 text-gray-400 text-sm">-</span>
                )}
            </div>

            {/* Remove Button Column */}
            <div className="flex justify-end">
                {!isIntegrated && (
                    <button
                        onClick={onRemove}
                        className="text-red-600 hover:text-red-800 p-1"
                    >
                        <X size={16} />
                    </button>
                )}
            </div>
        </div>
    );
}
