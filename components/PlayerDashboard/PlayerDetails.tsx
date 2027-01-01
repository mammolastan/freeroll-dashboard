// components/PlayerDashboard/PlayerDetails.tsx
"use client";

import { useState, useEffect, useCallback } from 'react';
import { DateRangeSelector } from './DateRangeSelector';
import Link from 'next/link';
import RotatingImageLoader from '../ui/RotatingImageLoader';
import { PlacementFrequencyChart } from './PlacementFrequencyChart'
import { DateRangePicker } from './DateRangePicker';
import { formatDateRangeText } from '@/lib/utils';
import { formatLeagueDate } from '@/lib/league-time';
import { TooltipProvider, MobileTooltipTrigger } from "@/components/ui/tooltip"
import VenueSelector from './VenueSelector';
import { BadgeData, BadgeGroup } from '@/components/ui/Badge';
import { ExpandableList } from '@/components/ui/ExpandableList';
import { HelpCircle, Swords } from "lucide-react"
import { KnockoutStats } from './KnockoutStats';
import { PersonalBestCard } from './PersonalBestCard';
import { useLeagueParam } from '@/lib/useLeagueParam';
import { useLeaguePrefix, useLeagueTimezone } from '@/lib/LeagueContext';

interface PlayerStats {
    quarterlyStats: {
        gamesPlayed: number;
        totalPoints: number;
        knockouts: number;
        finalTables: number;
        avgScore: number;
        finalTablePercentage: number;
        leagueRanking?: number | null;
        totalPlayers?: number | null;
    };
    placementFrequency: Array<{
        placement: number;
        frequency: number;
    }>;
    mostKnockedOutBy: Array<{
        name: string;
        count: number;
        uid: string;
        nickname: string | null;
    }>;
    mostKnockedOut: Array<{
        name: string;
        count: number;
        uid: string;
        nickname: string | null;
    }>;
    venueStats: Array<{
        venue: string;
        points: number;
    }>;
    recentGames: Array<{
        date: string;
        venue: string;
        placement: number;
        points: number;
        knockouts: number;
        fileName: string;
        game_uid: string;
    }>;
    earliestGameDate: string | null;
}
interface PlayerDetailsProps {
    playerUID: string;
    playerName: string;
    initialRange?: string | null;
    onRangeChange?: (range: string) => void;
}

// Keeps the previous Date object when the time is the same, so setting it doesn't refetch stats.
const keepIfSameTime = (next: Date | null) => (prev: Date | null) =>
    prev?.getTime() === next?.getTime() ? prev : next;


export function PlayerDetails({ playerUID, playerName, initialRange }: PlayerDetailsProps) {
    const [stats, setStats] = useState<PlayerStats | null>(null);
    const [badges, setBadges] = useState<BadgeData[]>([]);
    const [loading, setLoading] = useState(true);
    const [badgesLoading, setBadgesLoading] = useState(true);
    const [badgesEnabled, setBadgesEnabled] = useState(true);

    // League param for multi-tenant support
    const { appendLeagueParam, getLeagueConfigUrl, isReady: leagueParamReady } = useLeagueParam();
    const leaguePrefix = useLeaguePrefix();
    const timezone = useLeagueTimezone();

    // selectedRange should only hold values that exist in DateRangeSelector's options.
    // If initialRange is null, we let DateRangeSelector determine the default via onRangeChange.
    const [selectedRange, setSelectedRange] = useState<string>(initialRange ?? '');
    const [selectedVenue, setSelectedVenue] = useState("all");
    const [availableVenues, setAvailableVenues] = useState<string[]>([]);

    // State for dates
    const [startDate, setStartDate] = useState<Date | null>(() => {
        if (initialRange === 'all-time') return null;

        const currentDate = new Date();
        if (initialRange === 'current-month') {
            return new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
        }

        if (initialRange?.includes('Q')) {
            const [quarter, year] = initialRange.split('-');
            const quarterNum = parseInt(quarter.slice(1));
            const yearNum = parseInt(year);
            return new Date(yearNum, (quarterNum - 1) * 3, 1);
        }

        // Default to current quarter
        const currentQuarter = Math.floor(currentDate.getMonth() / 3);
        return new Date(currentDate.getFullYear(), currentQuarter * 3, 1);
    });

    const [endDate, setEndDate] = useState<Date | null>(() => {
        if (initialRange === 'all-time') return null;

        const currentDate = new Date();
        if (initialRange === 'current-month') {
            return new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0);
        }

        if (initialRange?.includes('Q')) {
            const [quarter, year] = initialRange.split('-');
            const quarterNum = parseInt(quarter.slice(1));
            const yearNum = parseInt(year);
            return new Date(yearNum, quarterNum * 3, 0);
        }

        // Default to current quarter
        const currentQuarter = Math.floor(currentDate.getMonth() / 3);
        return new Date(currentDate.getFullYear(), (currentQuarter + 1) * 3, 0);
    });

    // Custom date range state
    const [isCustomRange, setIsCustomRange] = useState(false);
    const [customStartDate, setCustomStartDate] = useState<Date | null>(null);
    const [customEndDate, setCustomEndDate] = useState<Date | null>(null);

    const fetchPlayerStats = useCallback(async (customStart?: Date, customEnd?: Date) => {
        setLoading(true);
        try {
            const params = new URLSearchParams();

            if (isCustomRange && customStart && customEnd) {
                params.append('startDate', customStart.toISOString());
                params.append('endDate', customEnd.toISOString());
            } else if (startDate) {
                params.append('startDate', startDate.toISOString());
                if (endDate) {
                    params.append('endDate', endDate.toISOString());
                }
            }
            // Add venue parameter
            params.append('venue', selectedVenue);

            const response = await fetch(appendLeagueParam(`/api/players/${playerUID}/stats?${params.toString()}`));
            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

            const data = await response.json();
            setStats(data);
            setAvailableVenues(data.availableVenues || []);
        } catch (error) {
            console.error('Failed to fetch player stats:', error);
            setStats(null);
        } finally {
            setLoading(false);
        }
    }, [playerUID, isCustomRange, startDate, endDate, selectedVenue, leagueParamReady, appendLeagueParam]);

    // Handle custom date range changes
    const handleCustomDateRangeChange = (startDate: Date, endDate: Date) => {
        setCustomStartDate(startDate);
        setCustomEndDate(endDate);
        setIsCustomRange(true);
        // Clear the selectedRange when using custom dates
        setSelectedRange('custom');
        fetchPlayerStats(startDate, endDate);
    };

    // Fetch stats when player is selected or date changes
    useEffect(() => {
        if (!leagueParamReady) return;

        if (playerUID) {
            if (!isCustomRange) {
                fetchPlayerStats();
            } else if (customStartDate && customEndDate) {
                fetchPlayerStats(customStartDate, customEndDate);
            }
        }
    }, [playerUID, startDate, endDate, isCustomRange, customStartDate, customEndDate, selectedVenue, leagueParamReady, fetchPlayerStats]);

    // Fetch league config to check if badges are enabled
    useEffect(() => {
        if (!leagueParamReady) return;

        async function fetchLeagueConfig() {
            try {
                const response = await fetch(getLeagueConfigUrl());
                if (!response.ok) throw new Error('Failed to fetch league config');
                const data = await response.json();
                setBadgesEnabled(data.badgesEnabled ?? true);
            } catch (error) {
                console.error('Error fetching league config:', error);
                // Default to true if fetch fails
                setBadgesEnabled(true);
            }
        }

        fetchLeagueConfig();
    }, [leagueParamReady, getLeagueConfigUrl]);

    // Fetch player badges (only if badges are enabled)
    useEffect(() => {
        if (!leagueParamReady) return;
        if (!badgesEnabled) {
            setBadgesLoading(false);
            return;
        }

        if (playerUID) {
            setBadgesLoading(true);
            fetch(appendLeagueParam(`/api/players/${playerUID}/badges`))
                .then(response => response.json())
                .then(data => {
                    setBadges(data);
                })
                .catch(error => {
                    console.error('Failed to fetch player badges:', error);
                    setBadges([]);
                })
                .finally(() => {
                    setBadgesLoading(false);
                });
        }
    }, [playerUID, leagueParamReady, appendLeagueParam, badgesEnabled]);

    if (loading) {
        return (
            <div className="text-center py-12 text-gray-600">
                <RotatingImageLoader
                    size="large"
                />
            </div>
        );
    }

    if (!stats) {
        return (
            <div className="text-center py-12 text-gray-600">
                No stats available for {playerName}
            </div>
        );
    }

    return (
        <TooltipProvider delayDuration={0} skipDelayDuration={0}>
            <div className="space-y-8">
                <div className="flex flex-col justify-between items-center gap-4">

                    {/* Player Badges Display */}
                    {badgesEnabled && !badgesLoading && badges.length > 0 && (
                        <div className="items-center text-center m-2">
                            <h3>Achievements</h3>
                            <BadgeGroup badges={badges} size="large" />

                        </div>
                    )}
                    {/* date selector */}
                    <div className="space-y-4">

                        <div className="flex items-center gap-2">

                            <button
                                onClick={() => setIsCustomRange(false)}
                                className={`px-4 py-2 rounded-lg transition-colors ${!isCustomRange
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-gray-100 text-gray-600'
                                    }`}
                            >
                                Preset Ranges
                            </button>
                            <button
                                onClick={() => setIsCustomRange(true)}
                                className={`px-4 py-2 rounded-lg transition-colors ${isCustomRange
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-gray-100 text-gray-600'
                                    }`}
                            >
                                Custom Range
                            </button>
                        </div>
                        {isCustomRange ? (
                            <DateRangePicker
                                onRangeChange={handleCustomDateRangeChange}
                                initialStartDate={customStartDate}
                                initialEndDate={customEndDate}
                            />
                        ) : (
                            <DateRangeSelector
                                selectedRange={selectedRange}
                                onRangeChange={(newStartDate, newEndDate, newRange, source) => {
                                    // The selector remounts and syncs again after every stats fetch,
                                    // so unchanged dates must not trigger another one.
                                    setStartDate(keepIfSameTime(newStartDate));
                                    setEndDate(keepIfSameTime(newEndDate));
                                    setSelectedRange(newRange);
                                    // Only remember what the user picked, so defaults can move to a new quarter
                                    if (source === 'user') {
                                        localStorage.setItem('selectedRange', newRange);
                                        // Drop a linked ?range= so a reload keeps the user's pick
                                        const url = new URL(window.location.href);
                                        if (url.searchParams.has('range')) {
                                            url.searchParams.delete('range');
                                            window.history.replaceState({}, '', url.toString());
                                        }
                                    }
                                }}
                            />
                        )}
                    </div>
                    <VenueSelector
                        venues={availableVenues}
                        selectedVenue={selectedVenue}
                        onVenueChange={setSelectedVenue}
                    />
                </div>
                <div className="flex flex-col">
                    <div className="text-xl font-medium text-white-600">
                        {formatDateRangeText(
                            isCustomRange ? customStartDate : startDate,
                            isCustomRange ? customEndDate : endDate,
                            selectedRange,
                            stats?.earliestGameDate ?? null,
                            isCustomRange
                        )}
                    </div>

                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">


                    <div className="bg-white rounded-xl shadow-md hover:shadow-lg transition-shadow duration-300">
                        <div className="bg-blue-50 p-4 rounded-t-xl border-b border-blue-100">
                            <h3 className="font-bold text-lg text-blue-900">Current time period</h3>
                        </div>
                        <div className="p-4 space-y-3 text-black">
                            {
                                selectedRange.includes('Q') && stats.quarterlyStats.leagueRanking && (
                                    <p>Rank: {`${stats.quarterlyStats.leagueRanking}${stats.quarterlyStats.totalPlayers
                                        ? ` of ${stats.quarterlyStats.totalPlayers}`
                                        : ''
                                        }`}
                                    </p>
                                )
                            }

                            <StatRow label="Games Played" value={stats.quarterlyStats.gamesPlayed} />
                            <StatRow label="Total Points" value={stats.quarterlyStats.totalPoints} />
                            <StatRow label="Knockouts" value={stats.quarterlyStats.knockouts} />
                            <StatRow label="Final Tables" value={stats.quarterlyStats.finalTables} />
                            <StatRow
                                label="FTP"
                                value={`${stats.quarterlyStats.finalTablePercentage.toFixed(1)}%`}
                                tooltip='Final Table Percentage: How often you reach the final table (top 8)'
                            />
                            <StatRow
                                label="Power Rating"
                                value={typeof stats.quarterlyStats.avgScore === 'number'
                                    ? stats.quarterlyStats.avgScore.toFixed(2)
                                    : '0.00'}
                                tooltip={`Average performance score across all games. Higher is better.
Math: log(total_players + 1 / Placement)`}
                            />
                            {selectedRange.includes('Q') && stats.quarterlyStats.leagueRanking && (
                                <StatRow
                                    label="League Ranking"
                                    value={`${stats.quarterlyStats.leagueRanking}${stats.quarterlyStats.totalPlayers
                                        ? ` of ${stats.quarterlyStats.totalPlayers}`
                                        : ''
                                        }`}
                                />
                            )}
                        </div>
                    </div>

                    {/* Head to Head Stats */}
                    {
                        selectedRange === 'all-time' && (
                            <div className="bg-white rounded-xl shadow-md hover:shadow-lg transition-shadow duration-300">
                                <div className="bg-purple-50 p-4 rounded-t-xl border-b border-purple-100">
                                    <h3 className="font-bold text-lg text-purple-900 flex items-center">
                                        <Swords className="mr-2 h-5 w-5" />
                                        Head to Head
                                    </h3>
                                </div>
                                <div className="p-4 space-y-4">
                                    <div>
                                        <div className="text-sm font-medium text-purple-900 mb-2">Most knocked out by:</div>
                                        <ExpandableList
                                            items={stats.mostKnockedOutBy}
                                            maxItems={10}
                                            renderItem={(player, index) => (
                                                <div key={player.name} className="flex items-baseline justify-between">
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-sm text-purple-700">{index + 1}.</span>
                                                        <Link
                                                            href={`${leaguePrefix}/players?uid=${encodeURIComponent(player.uid)}&range=${selectedRange}`}
                                                            className="freeroll-link"
                                                            onClick={(e) => {
                                                                e.preventDefault();
                                                                window.location.href = `${leaguePrefix}/players?uid=${encodeURIComponent(player.uid)}&range=${selectedRange}`;
                                                            }}
                                                        >
                                                            {player.nickname || player.name}
                                                        </Link>
                                                    </div>
                                                    <span className="text-sm font-medium text-purple-700">
                                                        {player.count} times
                                                    </span>
                                                </div>
                                            )}
                                        />
                                    </div>
                                    <div>
                                        <div className="text-sm font-medium text-purple-900 mb-2">Most knocked out:</div>
                                        <ExpandableList
                                            items={stats.mostKnockedOut}
                                            maxItems={10}
                                            renderItem={(player, index) => (
                                                <div key={player.name} className="flex items-baseline justify-between">
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-sm text-purple-700">{index + 1}.</span>
                                                        <a
                                                            href={`${leaguePrefix}/players?uid=${encodeURIComponent(player.uid)}&range=${selectedRange}`}
                                                            className="freeroll-link"
                                                            onClick={(e) => {
                                                                e.preventDefault();
                                                                window.location.href = `${leaguePrefix}/players?uid=${encodeURIComponent(player.uid)}&range=${selectedRange}`;
                                                            }}
                                                        >
                                                            {player.name}
                                                        </a>
                                                    </div>
                                                    <span className="text-sm font-medium text-purple-700">
                                                        {player.count} times
                                                    </span>
                                                </div>
                                            )}
                                        />
                                    </div>
                                </div>
                            </div>
                        )
                    }


                    {/* Venue Points */}
                    <div className="bg-white rounded-xl shadow-md hover:shadow-lg transition-shadow duration-300">
                        <div className="bg-green-50 p-4 rounded-t-xl border-b border-green-100">
                            <h3 className="font-bold text-lg text-green-900">Points by Venue</h3>
                        </div>
                        <div className="p-4">
                            <ExpandableList
                                items={stats.venueStats}
                                maxItems={10}
                                renderItem={(venue) => (
                                    <div key={venue.venue} className="flex justify-between items-center">
                                        <Link
                                            href={`${leaguePrefix}/venues?venue=${encodeURIComponent(venue.venue)}`}
                                            className="freeroll-link"
                                        >
                                            {venue.venue}
                                        </Link>
                                        <span className="font-medium text-green-600">{venue.points}</span>
                                    </div>
                                )}
                            />
                        </div>
                    </div>

                    {/* Placement Frequency */}
                    {stats?.placementFrequency && (
                        <PlacementFrequencyChart data={stats.placementFrequency} />
                    )}

                    {/* Recent Games */}
                    <div className="bg-white rounded-xl shadow-md hover:shadow-lg transition-shadow duration-300">
                        <div className="bg-amber-50 p-4 rounded-t-xl border-b border-amber-100">
                            <h3 className="font-bold text-lg text-amber-900">Recent Games</h3>
                        </div>
                        <div className="p-4">
                            <div className="space-y-4">
                                {stats.recentGames.slice(0, 5).map((game, index) => (
                                    <Link
                                        key={index}
                                        href={`${leaguePrefix}/games/${encodeURIComponent(game.game_uid)}`}
                                        className="block border-b border-gray-100 last:border-0 pb-3 last:pb-0 hover:bg-gray-50 transition-colors rounded-lg"
                                    >
                                        <div className="font-medium text-gray-800">{game.venue}</div>
                                        <div className="text-sm text-gray-500">
                                            {formatLeagueDate(game.date, timezone)}
                                        </div>
                                        <div className="mt-1 text-sm">
                                            <span className="text-amber-600">Place: {game.placement}</span>
                                            <span className="mx-2">•</span>
                                            <span className="text-green-600">Points: {game.points}</span>
                                            <span className="mx-2">•</span>
                                            <span className="text-blue-600">KOs: {game.knockouts}</span>
                                        </div>
                                    </Link>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
                {/* Personal Best Statistics Section */}
                <PersonalBestCard playerUID={playerUID} playerName={playerName} />
                {/* Knockout Statistics Section */}
                <KnockoutStats playerUID={playerUID} playerName={playerName} />
            </div>
        </TooltipProvider>
    );
}





function StatRow({ label, value, tooltip }: { label: string; value: string | number; tooltip?: string }) {
    if (!tooltip) {
        return (
            <div className="flex justify-between items-center">
                <span className="text-gray-600">{label}</span>
                <span className="font-medium text-gray-900">{value}</span>
            </div>
        );
    }

    return (
        <div className="flex justify-between items-center">
            <TooltipProvider>
                <MobileTooltipTrigger
                    content={<p>{tooltip}</p>}
                >
                    <span
                        className="text-gray-600 flex items-center gap-1 border-b border-dotted border-gray-400"
                    >
                        {label}
                        <HelpCircle size={12} className="text-gray-400" />
                    </span>
                </MobileTooltipTrigger>
            </TooltipProvider>
            <span className="font-medium text-gray-900">{value}</span>
        </div>
    );
}