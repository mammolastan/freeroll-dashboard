// tournament-entry/components/CreateTournamentModal.tsx
"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useSession } from "next-auth/react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Plus, Check, ChevronDown } from "lucide-react";
import type { VenueOption, LeagueAdmin, CompetitionPeriod, TournamentDraft } from "../types";

interface NewTournamentData {
  tournament_date: string;
  tournament_time: string;
  director_name: string;
  tournament_director_uid: string | null;
  title: string;
  venue_id: number | null;
  start_points: number;
  period_ids: number[];
  allow_chat: boolean;
  allow_self_checkin: boolean;
}

interface CreateTournamentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onTournamentCreated: (tournament: TournamentDraft) => void;
  leagueGameDefaults: {
    allowChat: boolean;
    allowSelfCheckIn: boolean;
    defaultStartPoints: number;
  };
}

export function CreateTournamentModal({
  isOpen,
  onClose,
  onTournamentCreated,
  leagueGameDefaults,
}: CreateTournamentModalProps) {
  const { data: session } = useSession();

  // Format today's date for input field (YYYY-MM-DD) using local timezone
  const getTodayDateString = () => {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const day = String(today.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  // Tournament form state
  const [newTournament, setNewTournament] = useState<NewTournamentData>({
    tournament_date: getTodayDateString(),
    tournament_time: "",
    director_name: "",
    tournament_director_uid: null,
    title: "",
    venue_id: null,
    start_points: leagueGameDefaults.defaultStartPoints,
    period_ids: [],
    allow_chat: leagueGameDefaults.allowChat,
    allow_self_checkin: leagueGameDefaults.allowSelfCheckIn,
  });

  // UI state
  const [showGameOptions, setShowGameOptions] = useState(false);
  const [showVenueDropdown, setShowVenueDropdown] = useState(false);
  const [showTDDropdown, setShowTDDropdown] = useState(false);

  // Data state
  const [venues, setVenues] = useState<VenueOption[]>([]);
  const [loadingVenues, setLoadingVenues] = useState(false);
  const [leagueAdmins, setLeagueAdmins] = useState<LeagueAdmin[]>([]);
  const [loadingAdmins, setLoadingAdmins] = useState(false);

  // Competition periods state
  const [availablePeriods, setAvailablePeriods] = useState<CompetitionPeriod[]>([]);
  const [periodsLoading, setPeriodsLoading] = useState(false);
  const [showNewPeriodModal, setShowNewPeriodModal] = useState(false);
  const [newPeriod, setNewPeriod] = useState({
    name: "",
    period_type: "monthly" as "monthly" | "quarterly",
    start_date: "",
    end_date: "",
  });
  const [savingNewPeriod, setSavingNewPeriod] = useState(false);

  const leagueId = session?.user?.leagueId ?? 1;
  const leagueSlug = session?.user?.leagueSlug;

  // Load venues from API
  const loadVenues = useCallback(async () => {
    setLoadingVenues(true);
    try {
      const response = await fetch("/api/venues/current-league?activeOnly=true");
      if (response.ok) {
        const data = await response.json();
        setVenues(data.venues || []);
      } else {
        setVenues([]);
      }
    } catch (error) {
      console.error("Error loading venues:", error);
      setVenues([]);
    } finally {
      setLoadingVenues(false);
    }
  }, []);

  // Load league admins
  const loadLeagueAdmins = useCallback(async () => {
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
  }, [leagueSlug]);

  // Load competition periods and auto-select matching ones
  const loadPeriods = useCallback(async (tournamentDate: string) => {
    setPeriodsLoading(true);
    try {
      const response = await fetch(`/api/competition-periods?league_id=${leagueId}`);
      if (response.ok) {
        const data = await response.json();
        const periods = data.periods || [];
        setAvailablePeriods(periods);

        // Auto-select periods that cover the tournament date
        if (tournamentDate) {
          const tournamentDateObj = new Date(tournamentDate);
          const matchingPeriodIds = periods
            .filter((period: CompetitionPeriod) => {
              const startDate = new Date(period.start_date);
              const endDate = new Date(period.end_date);
              return tournamentDateObj >= startDate && tournamentDateObj <= endDate;
            })
            .map((period: CompetitionPeriod) => period.id);

          setNewTournament((prev) => ({
            ...prev,
            period_ids: matchingPeriodIds,
          }));
        }
      }
    } catch (error) {
      console.error("Error loading periods:", error);
    } finally {
      setPeriodsLoading(false);
    }
  }, [leagueId]);

  // Load data when modal opens
  useEffect(() => {
    if (isOpen) {
      const todayDate = getTodayDateString();
      loadVenues();
      loadLeagueAdmins();
      loadPeriods(todayDate);

      // Set default TD to current user
      const currentUserUid = session?.user?.uid;
      const currentUserName = session?.user?.nickname || session?.user?.name || "";
      setNewTournament((prev) => ({
        ...prev,
        tournament_date: todayDate,
        tournament_director_uid: currentUserUid || null,
        director_name: currentUserName,
        start_points: leagueGameDefaults.defaultStartPoints,
        allow_chat: leagueGameDefaults.allowChat,
        allow_self_checkin: leagueGameDefaults.allowSelfCheckIn,
      }));
    }
  }, [isOpen, loadVenues, loadLeagueAdmins, loadPeriods, session?.user?.uid, session?.user?.nickname, session?.user?.name, leagueGameDefaults]);

  // Auto-select periods that cover a given date
  const autoSelectMatchingPeriods = useCallback((date: string) => {
    if (!date || availablePeriods.length === 0) return;

    const dateObj = new Date(date);
    const matchingPeriodIds = availablePeriods
      .filter((period) => {
        const startDate = new Date(period.start_date);
        const endDate = new Date(period.end_date);
        return dateObj >= startDate && dateObj <= endDate;
      })
      .map((period) => period.id);

    setNewTournament((prev) => ({
      ...prev,
      period_ids: matchingPeriodIds,
    }));
  }, [availablePeriods]);

  // Handle date change - auto-select matching periods
  const handleDateChange = (newDate: string) => {
    setNewTournament((prev) => ({
      ...prev,
      tournament_date: newDate,
    }));
    autoSelectMatchingPeriods(newDate);
  };

  // Handle venue selection
  const handleVenueSelect = (venueId: number) => {
    setNewTournament({
      ...newTournament,
      venue_id: venueId,
    });
    setShowVenueDropdown(false);
  };

  // Get selected venue name for display
  const getSelectedVenueName = (): string => {
    if (!newTournament.venue_id) return "";
    const venue = venues.find((v) => v.id === newTournament.venue_id);
    return venue?.name || "";
  };

  // Create tournament
  const createTournament = async () => {
    if (!newTournament.tournament_date || !newTournament.venue_id) {
      alert("Date and venue are required");
      return;
    }

    try {
      const response = await fetch("/api/tournament-drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newTournament),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to create tournament");
      }

      const tournament = await response.json();

      // Reset form
      setNewTournament({
        tournament_date: getTodayDateString(),
        tournament_time: "",
        director_name: "",
        tournament_director_uid: null,
        title: "",
        venue_id: null,
        start_points: leagueGameDefaults.defaultStartPoints,
        period_ids: [],
        allow_chat: leagueGameDefaults.allowChat,
        allow_self_checkin: leagueGameDefaults.allowSelfCheckIn,
      });
      setShowGameOptions(false);
      onTournamentCreated(tournament);
      onClose();
    } catch (error) {
      console.error("Error creating tournament:", error);
      alert(
        `Failed to create tournament: ${error instanceof Error ? error.message : "Unknown error"}`
      );
    }
  };

  // Create new competition period
  const createNewPeriod = async () => {
    if (!newPeriod.name || !newPeriod.start_date || !newPeriod.end_date) {
      alert("Please fill in all required fields");
      return;
    }

    setSavingNewPeriod(true);
    try {
      const response = await fetch("/api/competition-periods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          league_id: leagueId,
          ...newPeriod,
        }),
      });

      if (response.ok) {
        const created = await response.json();
        // Add to available periods and select it
        setAvailablePeriods((prev) => [...prev, created.period]);
        setNewTournament((prev) => ({
          ...prev,
          period_ids: [...prev.period_ids, created.period.id],
        }));
        setShowNewPeriodModal(false);
        setNewPeriod({
          name: "",
          period_type: "monthly",
          start_date: "",
          end_date: "",
        });
      } else {
        const error = await response.json();
        alert(`Failed to create period: ${error.error || "Unknown error"}`);
      }
    } catch (error) {
      console.error("Error creating period:", error);
      alert("Failed to create period");
    } finally {
      setSavingNewPeriod(false);
    }
  };

  // Prefill helpers for periods
  const prefillCurrentMonth = () => {
    const now = new Date();
    const monthNames = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];
    const year = now.getFullYear();
    const month = now.getMonth();
    const startDate = `${year}-${String(month + 1).padStart(2, "0")}-01`;
    const lastDay = new Date(year, month + 1, 0).getDate();
    const endDate = `${year}-${String(month + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

    setNewPeriod({
      name: `${monthNames[month]} ${year}`,
      period_type: "monthly",
      start_date: startDate,
      end_date: endDate,
    });
  };

  const prefillCurrentQuarter = () => {
    const now = new Date();
    const year = now.getFullYear();
    const quarter = Math.floor(now.getMonth() / 3) + 1;
    const quarterStartMonth = (quarter - 1) * 3;
    const quarterEndMonth = quarterStartMonth + 2;
    const startDate = `${year}-${String(quarterStartMonth + 1).padStart(2, "0")}-01`;
    const lastDay = new Date(year, quarterEndMonth + 1, 0).getDate();
    const endDate = `${year}-${String(quarterEndMonth + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

    setNewPeriod({
      name: `Q${quarter} ${year}`,
      period_type: "quarterly",
      start_date: startDate,
      end_date: endDate,
    });
  };

  if (!isOpen) return null;

  return (
    <>
      {/* Main Create Modal */}
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-start justify-center z-50 overflow-y-auto py-4">
        <Card className="w-full max-w-96 mx-4 my-auto max-h-[calc(100vh-2rem)] overflow-y-auto">
          <CardHeader>
            <CardTitle>Create New Tournament</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-900 mb-1">
                  Time
                </label>
                <select
                  value={newTournament.tournament_time}
                  onChange={(e) =>
                    setNewTournament({
                      ...newTournament,
                      tournament_time: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 border rounded text-black"
                >
                  <option value="">Select time...</option>
                  {Array.from({ length: 17 }, (_, i) => {
                    const totalMinutes = 13 * 60 + i * 30;
                    const hour = Math.floor(totalMinutes / 60);
                    const minute = totalMinutes % 60;

                    if (hour > 21) return null;

                    const time24 = `${hour.toString().padStart(2, "0")}:${minute.toString().padStart(2, "0")}`;
                    const hour12 = hour > 12 ? hour - 12 : hour;
                    const displayTime = `${hour12}:${minute.toString().padStart(2, "0")} PM`;

                    return (
                      <option key={time24} value={time24}>
                        {displayTime}
                      </option>
                    );
                  }).filter(Boolean)}
                </select>
              </div>

              {/* Competition Periods Selector */}
              {availablePeriods.length > 0 && (
                <div className="col-span-2">
                  <div className="flex items-center justify-between mb-2">
                    <label className="block text-sm font-medium text-gray-900">
                      Competition Periods
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowNewPeriodModal(true)}
                      className="flex items-center gap-1 px-2 py-1 text-xs bg-gray-100 hover:bg-gray-200 text-gray-700 rounded transition-colors"
                      title="Add new competition period"
                    >
                      <Plus size={12} />
                      New
                    </button>
                  </div>
                  {periodsLoading ? (
                    <div className="text-sm text-gray-500">
                      Loading periods...
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {/* Monthly Periods */}
                      {availablePeriods.filter((p) => p.period_type === "monthly").length > 0 && (
                        <div>
                          <div className="text-xs font-medium text-gray-600 mb-1">
                            Monthly
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {availablePeriods
                              .filter((p) => p.period_type === "monthly")
                              .slice(0, 6)
                              .map((period) => (
                                <label
                                  key={period.id}
                                  className={`flex items-center gap-1.5 px-2 py-1 rounded border cursor-pointer text-sm ${
                                    newTournament.period_ids.includes(period.id)
                                      ? "bg-blue-100 border-blue-500 text-blue-800"
                                      : "bg-gray-50 border-gray-300 text-gray-700 hover:bg-gray-100"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={newTournament.period_ids.includes(period.id)}
                                    onChange={(e) => {
                                      const newIds = e.target.checked
                                        ? [...newTournament.period_ids, period.id]
                                        : newTournament.period_ids.filter((id) => id !== period.id);
                                      setNewTournament((prev) => ({
                                        ...prev,
                                        period_ids: newIds,
                                      }));
                                    }}
                                    className="sr-only"
                                  />
                                  {newTournament.period_ids.includes(period.id) && (
                                    <Check size={12} className="text-blue-600" />
                                  )}
                                  {period.name}
                                </label>
                              ))}
                          </div>
                        </div>
                      )}

                      {/* Quarterly Periods */}
                      {availablePeriods.filter((p) => p.period_type === "quarterly").length > 0 && (
                        <div>
                          <div className="text-xs font-medium text-gray-600 mb-1">
                            Quarterly
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {availablePeriods
                              .filter((p) => p.period_type === "quarterly")
                              .slice(0, 4)
                              .map((period) => (
                                <label
                                  key={period.id}
                                  className={`flex items-center gap-1.5 px-2 py-1 rounded border cursor-pointer text-sm ${
                                    newTournament.period_ids.includes(period.id)
                                      ? "bg-green-100 border-green-500 text-green-800"
                                      : "bg-gray-50 border-gray-300 text-gray-700 hover:bg-gray-100"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={newTournament.period_ids.includes(period.id)}
                                    onChange={(e) => {
                                      const newIds = e.target.checked
                                        ? [...newTournament.period_ids, period.id]
                                        : newTournament.period_ids.filter((id) => id !== period.id);
                                      setNewTournament((prev) => ({
                                        ...prev,
                                        period_ids: newIds,
                                      }));
                                    }}
                                    className="sr-only"
                                  />
                                  {newTournament.period_ids.includes(period.id) && (
                                    <Check size={12} className="text-green-600" />
                                  )}
                                  {period.name}
                                </label>
                              ))}
                          </div>
                        </div>
                      )}

                      {/* Warning if no periods match */}
                      {newTournament.tournament_date &&
                        newTournament.period_ids.length === 0 && (
                          <div className="text-xs text-amber-600 bg-amber-50 px-2 py-1 rounded">
                            No active periods cover this date. The game will not appear in rankings until a period is created.
                          </div>
                        )}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-900 mb-1">
                  Venue *
                </label>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowVenueDropdown(!showVenueDropdown)}
                    className="w-full px-3 py-2 border rounded text-black text-left bg-white flex items-center justify-between"
                  >
                    <span className={newTournament.venue_id ? "text-black" : "text-gray-500"}>
                      {getSelectedVenueName() || "Select venue..."}
                    </span>
                    <ChevronDown size={16} />
                  </button>

                  {showVenueDropdown && (
                    <div className="absolute z-10 w-full mt-1 bg-white border rounded shadow-lg max-h-60 overflow-y-auto">
                      {loadingVenues ? (
                        <div className="px-3 py-2 text-gray-500">Loading venues...</div>
                      ) : venues.length === 0 ? (
                        <div className="px-3 py-2 text-gray-500">
                          No venues available. Add venues in the admin settings.
                        </div>
                      ) : (
                        venues.map((venue) => (
                          <button
                            key={venue.id}
                            type="button"
                            onClick={() => handleVenueSelect(venue.id)}
                            className={`w-full px-3 py-2 text-left hover:bg-gray-100 text-black ${
                              newTournament.venue_id === venue.id ? "bg-blue-50" : ""
                            }`}
                          >
                            {venue.name}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-900 mb-1">
                  Tournament Director
                </label>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowTDDropdown(!showTDDropdown)}
                    className="w-full px-3 py-2 border rounded text-black text-left bg-white flex items-center justify-between"
                  >
                    <span className={newTournament.tournament_director_uid ? "text-black" : "text-gray-500"}>
                      {newTournament.director_name || "Select director..."}
                    </span>
                    <ChevronDown size={16} />
                  </button>

                  {showTDDropdown && (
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
                                setNewTournament({
                                  ...newTournament,
                                  tournament_director_uid: admin.playerUid,
                                  director_name: displayName,
                                });
                                setShowTDDropdown(false);
                              }}
                              className={`w-full px-3 py-2 text-left hover:bg-gray-100 text-black ${
                                newTournament.tournament_director_uid === admin.playerUid
                                  ? "bg-blue-50"
                                  : ""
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
                  Title
                  <span className="ml-1 text-xs text-gray-500 font-normal">(optional)</span>
                </label>
                <textarea
                  rows={1}
                  value={newTournament.title}
                  onChange={(e) =>
                    setNewTournament({
                      ...newTournament,
                      title: e.target.value,
                    })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                  }}
                  className="w-full px-3 py-2 border rounded text-black resize-none overflow-hidden"
                  placeholder="Custom display title"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-900 mb-1">
                  Date *
                </label>
                <input
                  type="date"
                  value={newTournament.tournament_date}
                  onChange={(e) => handleDateChange(e.target.value)}
                  className="w-full px-3 py-2 border rounded text-black"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-900 mb-1">
                  Start Points
                </label>
                <input
                  type="number"
                  value={newTournament.start_points}
                  onChange={(e) =>
                    setNewTournament({
                      ...newTournament,
                      start_points: parseInt(e.target.value) || 0,
                    })
                  }
                  className="w-full px-3 py-2 border rounded text-black"
                  placeholder="Starting points"
                />
              </div>

              {/* Game Options Collapsible */}
              <div className="border-t pt-4">
                <button
                  type="button"
                  onClick={() => setShowGameOptions(!showGameOptions)}
                  className="flex items-center gap-2 text-sm font-medium text-gray-700 hover:text-gray-900"
                >
                  <ChevronDown
                    className={`h-4 w-4 transition-transform ${showGameOptions ? "rotate-180" : ""}`}
                  />
                  Game Options
                </button>
                {showGameOptions && (
                  <div className="mt-3 space-y-3 pl-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <label className="block text-sm font-medium text-gray-900">
                          Allow Chat
                        </label>
                        <p className="text-xs text-gray-500">
                          {newTournament.allow_chat ? "Chat enabled" : "Chat disabled"}
                        </p>
                      </div>
                      <select
                        value={newTournament.allow_chat ? "on" : "off"}
                        onChange={(e) => {
                          setNewTournament({
                            ...newTournament,
                            allow_chat: e.target.value === "on",
                          });
                        }}
                        className="px-3 py-1.5 border rounded text-black text-sm"
                      >
                        <option value="on">On</option>
                        <option value="off">Off</option>
                      </select>
                    </div>
                    {/* Allow Self Check-In */}
                    <div className="flex items-center justify-between">
                      <div>
                        <label className="block text-sm font-medium text-gray-900">
                          Allow Self Check-In
                        </label>
                        <p className="text-xs text-gray-500">
                          {newTournament.allow_self_checkin
                            ? "Self check-in enabled"
                            : "Self check-in disabled"}
                        </p>
                      </div>
                      <select
                        value={newTournament.allow_self_checkin ? "on" : "off"}
                        onChange={(e) => {
                          setNewTournament({
                            ...newTournament,
                            allow_self_checkin: e.target.value === "on",
                          });
                        }}
                        className="px-3 py-1.5 border rounded text-black text-sm"
                      >
                        <option value="on">On</option>
                        <option value="off">Off</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex gap-2 pt-4">
                <button
                  onClick={createTournament}
                  className="flex-1 px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700"
                >
                  Create Tournament
                </button>
                <button
                  onClick={() => {
                    onClose();
                    setShowVenueDropdown(false);
                  }}
                  className="flex-1 px-4 py-2 bg-gray-600 text-white rounded hover:bg-gray-700"
                >
                  Cancel
                </button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* New Competition Period Modal */}
      {showNewPeriodModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-start justify-center z-[60] overflow-y-auto py-4">
          <Card className="w-full max-w-96 mx-4 my-auto max-h-[calc(100vh-2rem)] overflow-y-auto">
            <CardHeader>
              <CardTitle className="text-lg">Add Competition Period</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {/* Quick fill buttons */}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={prefillCurrentMonth}
                    className="flex-1 px-3 py-2 bg-blue-100 hover:bg-blue-200 text-blue-800 rounded text-sm transition-colors"
                  >
                    New Month
                  </button>
                  <button
                    type="button"
                    onClick={prefillCurrentQuarter}
                    className="flex-1 px-3 py-2 bg-green-100 hover:bg-green-200 text-green-800 rounded text-sm transition-colors"
                  >
                    New Quarter
                  </button>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-900 mb-1">
                    Period Name *
                  </label>
                  <textarea
                    rows={1}
                    value={newPeriod.name}
                    onChange={(e) => setNewPeriod({ ...newPeriod, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.preventDefault();
                    }}
                    className="w-full px-3 py-2 border rounded text-black resize-none overflow-hidden"
                    placeholder="e.g., January 2026 or Q1 2026"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-900 mb-1">
                    Period Type *
                  </label>
                  <select
                    value={newPeriod.period_type}
                    onChange={(e) =>
                      setNewPeriod({
                        ...newPeriod,
                        period_type: e.target.value as "monthly" | "quarterly",
                      })
                    }
                    className="w-full px-3 py-2 border rounded text-black"
                  >
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-gray-900 mb-1">
                      Start Date *
                    </label>
                    <input
                      type="date"
                      value={newPeriod.start_date}
                      onChange={(e) => setNewPeriod({ ...newPeriod, start_date: e.target.value })}
                      className="w-full px-3 py-2 border rounded text-black"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-900 mb-1">
                      End Date *
                    </label>
                    <input
                      type="date"
                      value={newPeriod.end_date}
                      onChange={(e) => setNewPeriod({ ...newPeriod, end_date: e.target.value })}
                      className="w-full px-3 py-2 border rounded text-black"
                    />
                  </div>
                </div>

                <div className="flex gap-2 pt-4">
                  <button
                    onClick={createNewPeriod}
                    disabled={savingNewPeriod}
                    className="flex-1 px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50"
                  >
                    {savingNewPeriod ? "Creating..." : "Create Period"}
                  </button>
                  <button
                    onClick={() => {
                      setShowNewPeriodModal(false);
                      setNewPeriod({
                        name: "",
                        period_type: "monthly",
                        start_date: "",
                        end_date: "",
                      });
                    }}
                    className="flex-1 px-4 py-2 bg-gray-600 text-white rounded hover:bg-gray-700"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
