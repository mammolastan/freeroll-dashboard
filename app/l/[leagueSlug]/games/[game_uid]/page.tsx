// app/l/[leagueSlug]/games/[game_uid]/page.tsx
'use client'
import { useState, useEffect, use } from 'react'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Star, Users, ArrowLeft, Swords, Zap } from 'lucide-react'
import Link from 'next/link'
import RotatingImageLoader from '@/components/ui/RotatingImageLoader'
import PlayerAvatar from '@/components/ui/PlayerAvatar'
import { useLeaguePrefix } from '@/lib/LeagueContext'

interface TriggerAward {
    name: string
    icon: string | null
    quantity: number
    points: number
}

interface Player {
    name: string
    uid: string
    placement: number
    knockouts: number
    hitman: string | null
    totalPoints: number
    startPoints: number
    hitPoints: number
    placementPoints: number
    nickname: string | null
    photo_url: string | null
    triggers?: TriggerAward[]
}

interface CompetitionPeriod {
    name: string
    period_type: string
}

interface GameDetails {
    players: Player[]
    venue: string
    game_title?: string | null
    date: string
    totalPlayers: number
    totalKnockouts: number
    averagePoints: number
    periods?: CompetitionPeriod[]
}

// Simpler date formatting function that preserves UTC
function formatGameDate(isoDateString: string): string {
    const date = new Date(isoDateString);
    return date.toLocaleDateString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    });
}

export default function GamePage({ params }: { params: Promise<{ game_uid: string }> }) {
    const resolvedParams = use(params)
    const [gameDetails, setGameDetails] = useState<GameDetails | null>(null)
    const [loading, setLoading] = useState(true)
    const leaguePrefix = useLeaguePrefix()

    useEffect(() => {
        async function fetchGameDetails() {
            try {
                const response = await fetch(`/api/games/${resolvedParams.game_uid}`)
                const data = await response.json()
                setGameDetails(data)
            } catch (error) {
                console.error('Failed to fetch game details:', error)
            } finally {
                setLoading(false)
            }
        }

        if (resolvedParams.game_uid) {
            fetchGameDetails()
        }
    }, [resolvedParams.game_uid])

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <RotatingImageLoader
                    size="large"
                />
            </div>
        )
    }

    if (!gameDetails) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="text-xl text-gray-600">Game not found</div>
            </div>
        )
    }

    return (
        <div className="container mx-auto px-4 py-8">
            <Link
                href={`${leaguePrefix}/games`}
                className="inline-flex items-center text-blue-600 hover:text-blue-800 mb-6"
            >
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back to Games
            </Link>

            <div className="mb-8">
                <h1 className="text-3xl font-bold mb-2">{gameDetails.game_title || gameDetails.venue}</h1>
                {gameDetails.game_title && gameDetails.game_title !== gameDetails.venue && (
                    <p className="text-lg opacity-90 mb-1">{gameDetails.venue}</p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                    <span className="opacity-75">
                        {formatGameDate(gameDetails.date)}
                    </span>
                    {gameDetails.periods?.map((period) => (
                        <span
                            key={period.name}
                            className={`text-xs px-2 py-0.5 rounded ${
                                period.period_type === "monthly"
                                    ? "bg-blue-100 text-blue-800"
                                    : "bg-green-100 text-green-800"
                            }`}
                        >
                            {period.name}
                        </span>
                    ))}
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
                <Card>
                    <CardHeader className="bg-blue-50">
                        <CardTitle className="flex items-center text-blue-900">
                            <Users className="mr-2" />
                            Players
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-3xl font-bold text-blue-600">
                            {gameDetails.totalPlayers}
                        </div>
                    </CardContent>
                </Card>
            </div>

            <Card>
                <CardHeader className="bg-gray-50">
                    <CardTitle>Player Results</CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="divide-y">
                        {gameDetails.players.map((player, index) => (
                            <div
                                key={player.uid}
                                className="py-4 flex flex-col md:flex-row md:items-center md:justify-between"
                            >
                                <div className="flex items-center gap-4 mb-2 md:mb-0">
                                    <div className={`w-8 h-8 rounded-full flex items-center justify-center
                                        ${index === 0 ? 'bg-amber-500 text-white' :
                                            index === 1 ? 'bg-gray-500 text-white' :
                                                index === 2 ? 'bg-orange-500 text-white' :
                                                    'bg-gray-100 text-gray-600'}`}
                                    >
                                        {player.placement}
                                    </div>
                                    {player.photo_url && (
                                        <PlayerAvatar
                                            photoUrl={player.photo_url}
                                            name={player.nickname || player.name}
                                            uid={player.uid}
                                            size="sm"
                                            showFallback={false}
                                        />
                                    )}
                                    <Link
                                        href={`${leaguePrefix}/players?uid=${encodeURIComponent(player.uid)}`}
                                        className="freeroll-link font-medium"
                                    >
                                        {player.nickname || player.name}
                                    </Link>
                                </div>
                                <div className="flex flex-wrap gap-4 text-sm text-black">
                                    <div className="flex items-center">
                                        {player.totalPoints > 0 && (
                                            <>
                                                <Star className="w-4 h-4 mr-1 text-blue-500" />
                                                <span>{player.totalPoints} pts</span>
                                            </>
                                        )}
                                    </div>
                                    {/* Trigger Awards */}
                                    {player.triggers && player.triggers.length > 0 && (
                                        <div className="flex items-center gap-1">
                                            {player.triggers.map((trigger, triggerIndex) => (
                                                <span
                                                    key={triggerIndex}
                                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-yellow-100 text-yellow-800 text-xs rounded"
                                                    title={`${trigger.name}: +${trigger.points} pts`}
                                                >
                                                    {trigger.icon ? (
                                                        <span>{trigger.icon}</span>
                                                    ) : (
                                                        <Zap className="w-3 h-3 text-yellow-600" />
                                                    )}
                                                    {trigger.quantity > 1 && (
                                                        <span className="font-medium">x{trigger.quantity}</span>
                                                    )}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                    <div className="flex items-center">
                                        <Swords className="w-4 h-4 mr-1" />
                                        <span>{player.knockouts} KOs</span>
                                    </div>
                                    {player.hitman && (
                                        <div className="flex items-center text-gray-600">

                                            <span>Eliminated by {player.hitman}</span>
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                </CardContent>
            </Card>
        </div>
    )
}
