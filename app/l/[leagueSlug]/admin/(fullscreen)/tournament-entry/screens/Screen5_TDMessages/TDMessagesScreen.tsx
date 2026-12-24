// app/admin/tournament-entry/screens/Screen5_TDMessages/TDMessagesScreen.tsx

"use client";

import React, { useState, useRef, useEffect } from "react";
import {
  Megaphone,
  Send,
  Loader2,
  CheckCircle,
  AlertCircle,
  Sparkles,
  Shuffle,
  Target,
  Camera,
  Upload,
  X,
  Tv,
  Award,
} from "lucide-react";
import Image from "next/image";
import { TournamentFeed } from "@/components/TournamentFeed/TournamentFeed";
import { ScreenNumber } from "../../hooks/useScreenRouter";

interface TournamentDraft {
  id: number;
  tournament_date: string;
  director_name: string;
  title?: string | null;
  venue: string | null;
  venue_id: number | null;
  start_points: number;
  status: "in_progress" | "finalized" | "integrated";
  created_at: string;
  updated_at: string;
  player_count: number;
  blind_schedule?: string;
}

interface TDMessagesScreenProps {
  currentDraft: TournamentDraft | null;
  currentScreen: ScreenNumber;
  onScreenChange: (screen: ScreenNumber) => void;
}

export function TDMessagesScreen({
  currentDraft,
  currentScreen,
  onScreenChange,
}: TDMessagesScreenProps) {
  const [message, setMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Special hand generator state
  const [specialHand, setSpecialHand] = useState<{
    hand: string;
    playerName: string;
  } | null>(null);
  const [isGeneratingHand, setIsGeneratingHand] = useState(false);
  const [handError, setHandError] = useState<string | null>(null);

  // Bounty randomizer state
  const [bountyPlayer, setBountyPlayer] = useState<string | null>(null);
  const [isGeneratingBounty, setIsGeneratingBounty] = useState(false);
  const [bountyError, setBountyError] = useState<string | null>(null);

  // Photo upload state
  const [selectedPhoto, setSelectedPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoCaption, setPhotoCaption] = useState("");
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [photoFeedback, setPhotoFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  // Featured modules state
  const [featuredSettings, setFeaturedSettings] = useState<{
    otherActiveGames: boolean;
    recentBadges: boolean;
    badgesEnabled: boolean;
    isLoading: boolean;
    isDefaultOtherActiveGames: boolean;
    isDefaultRecentBadges: boolean;
  }>({
    otherActiveGames: true,
    recentBadges: true,
    badgesEnabled: true,
    isLoading: true,
    isDefaultOtherActiveGames: true,
    isDefaultRecentBadges: true,
  });
  const [isUpdatingFeatured, setIsUpdatingFeatured] = useState(false);

  // Fetch featured settings on mount
  useEffect(() => {
    if (!currentDraft?.id) return;

    const fetchFeaturedSettings = async () => {
      try {
        const res = await fetch(
          `/api/tournament-drafts/${currentDraft.id}/featured-settings`
        );
        if (res.ok) {
          const data = await res.json();
          setFeaturedSettings({
            otherActiveGames: data.effectiveSettings.otherActiveGames ?? true,
            recentBadges: data.effectiveSettings.recentBadges ?? true,
            badgesEnabled: data.badgesEnabled ?? true,
            isLoading: false,
            isDefaultOtherActiveGames: data.gameOverrides.otherActiveGames === undefined,
            isDefaultRecentBadges: data.gameOverrides.recentBadges === undefined,
          });
        } else {
          setFeaturedSettings((prev) => ({ ...prev, isLoading: false }));
        }
      } catch (err) {
        console.error("Failed to fetch featured settings:", err);
        setFeaturedSettings((prev) => ({ ...prev, isLoading: false }));
      }
    };

    fetchFeaturedSettings();
  }, [currentDraft?.id]);

  const handleToggleFeaturedModule = async (
    module: "otherActiveGames" | "recentBadges",
    newValue: boolean
  ) => {
    if (!currentDraft?.id || isUpdatingFeatured) return;

    setIsUpdatingFeatured(true);

    try {
      const res = await fetch(
        `/api/tournament-drafts/${currentDraft.id}/featured-settings`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [module]: newValue }),
        }
      );

      if (res.ok) {
        const data = await res.json();
        setFeaturedSettings({
          otherActiveGames: data.effectiveSettings.otherActiveGames ?? true,
          recentBadges: data.effectiveSettings.recentBadges ?? true,
          badgesEnabled: data.badgesEnabled ?? true,
          isLoading: false,
          isDefaultOtherActiveGames: data.gameOverrides.otherActiveGames === undefined,
          isDefaultRecentBadges: data.gameOverrides.recentBadges === undefined,
        });
      }
    } catch (err) {
      console.error("Failed to update featured settings:", err);
    } finally {
      setIsUpdatingFeatured(false);
    }
  };

  const handleResetToDefault = async (module: "otherActiveGames" | "recentBadges") => {
    if (!currentDraft?.id || isUpdatingFeatured) return;

    setIsUpdatingFeatured(true);

    try {
      const res = await fetch(
        `/api/tournament-drafts/${currentDraft.id}/featured-settings`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [module]: null }), // null resets to league default
        }
      );

      if (res.ok) {
        const data = await res.json();
        setFeaturedSettings({
          otherActiveGames: data.effectiveSettings.otherActiveGames ?? true,
          recentBadges: data.effectiveSettings.recentBadges ?? true,
          badgesEnabled: data.badgesEnabled ?? true,
          isLoading: false,
          isDefaultOtherActiveGames: data.gameOverrides.otherActiveGames === undefined,
          isDefaultRecentBadges: data.gameOverrides.recentBadges === undefined,
        });
      }
    } catch (err) {
      console.error("Failed to reset featured settings:", err);
    } finally {
      setIsUpdatingFeatured(false);
    }
  };

  const handleSpecialsClick = () => {
    const specialsText = "Special hand: \nDrink specials: \nMayor: ";
    const cursorPosition = "Special hand: ".length;
    setMessage(specialsText);

    // Focus and set cursor position after state update
    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(cursorPosition, cursorPosition);
      }
    }, 0);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!currentDraft || !message.trim() || isSubmitting) return;

    setIsSubmitting(true);
    setFeedback(null);

    try {
      const response = await fetch(
        `/api/tournament-drafts/${currentDraft.id}/td-message`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: message.trim() }),
        },
      );

      const data = await response.json();

      if (response.ok) {
        setFeedback({ type: "success", text: "Message sent!" });
        setMessage("");
        setTimeout(() => setFeedback(null), 3000);
      } else {
        setFeedback({
          type: "error",
          text: data.error || "Failed to send message",
        });
      }
    } catch (error) {
      console.error("Error sending TD message:", error);
      setFeedback({
        type: "error",
        text: "Failed to send message. Please try again.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGenerateSpecialHand = async () => {
    setIsGeneratingHand(true);
    setHandError(null);

    try {
      const response = await fetch("/api/random-favorite-hand");
      const data = await response.json();

      if (response.ok) {
        setSpecialHand({ hand: data.hand, playerName: data.playerName });
      } else {
        setHandError(data.error || "Failed to generate special hand");
      }
    } catch (error) {
      console.error("Error generating special hand:", error);
      setHandError("Failed to generate special hand");
    } finally {
      setIsGeneratingHand(false);
    }
  };

  const handleGenerateBounty = async () => {
    if (!currentDraft) return;
    setIsGeneratingBounty(true);
    setBountyError(null);

    try {
      const response = await fetch(
        `/api/tournament-drafts/${currentDraft.id}/random-bounty`,
      );
      const data = await response.json();

      if (response.ok) {
        setBountyPlayer(data.playerName);
      } else {
        setBountyError(data.error || "Failed to generate bounty");
      }
    } catch (error) {
      console.error("Error generating bounty:", error);
      setBountyError("Failed to generate bounty");
    } finally {
      setIsGeneratingBounty(false);
    }
  };

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file type (including HEIC/HEIF for iPhone photos)
    const validTypes = [
      "image/jpeg",
      "image/png",
      "image/gif",
      "image/webp",
      "image/heic",
      "image/heif",
    ];
    if (!validTypes.includes(file.type)) {
      setPhotoFeedback({
        type: "error",
        text: "Invalid file type. Use JPG, PNG, GIF, WebP, or HEIC.",
      });
      return;
    }

    // Validate file size (10MB max)
    if (file.size > 10 * 1024 * 1024) {
      setPhotoFeedback({
        type: "error",
        text: "File too large. Maximum size is 10MB.",
      });
      return;
    }

    setSelectedPhoto(file);
    setPhotoFeedback(null);

    // Create preview URL
    const reader = new FileReader();
    reader.onloadend = () => {
      setPhotoPreview(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleClearPhoto = () => {
    setSelectedPhoto(null);
    setPhotoPreview(null);
    setPhotoCaption("");
    setPhotoFeedback(null);
    if (photoInputRef.current) {
      photoInputRef.current.value = "";
    }
  };

  const handleUploadPhoto = async () => {
    if (!currentDraft || !selectedPhoto) return;

    setIsUploadingPhoto(true);
    setPhotoFeedback(null);

    try {
      const formData = new FormData();
      formData.append("photo", selectedPhoto);
      if (photoCaption.trim()) {
        formData.append("caption", photoCaption.trim());
      }

      const response = await fetch(
        `/api/tournament-drafts/${currentDraft.id}/feed/photo`,
        {
          method: "POST",
          body: formData,
        },
      );

      const data = await response.json();

      if (response.ok) {
        setPhotoFeedback({ type: "success", text: "Photo uploaded!" });
        handleClearPhoto();
        setTimeout(() => setPhotoFeedback(null), 3000);
      } else {
        setPhotoFeedback({
          type: "error",
          text: data.error || "Failed to upload photo",
        });
      }
    } catch (error) {
      console.error("Error uploading photo:", error);
      setPhotoFeedback({
        type: "error",
        text: "Failed to upload photo. Please try again.",
      });
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const charCount = message.length;
  const maxChars = 500;
  const isOverLimit = charCount > maxChars;

  if (!currentDraft) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 flex items-center justify-center p-8">
        <div className="text-center">
          <h1 className="text-4xl font-bold text-cyan-300 mb-4">
            No Active Tournament
          </h1>
          <p className="text-gray-400 text-lg">
            Please create or select a tournament on Screen 1 (Full Admin)
          </p>
          <div className="mt-8 text-sm text-gray-500">
            Press 1 to go to Full Admin
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 p-6">

      {/* Header */}
      <div className="mb-6 text-center">
        <h1 className="text-4xl font-bold text-cyan-300 mb-1 drop-shadow-[0_0_20px_rgba(6,182,212,0.5)]">
          Feed Management
        </h1>
        <p className="text-lg text-gray-400">
          {currentDraft.title || currentDraft.venue || 'Tournament'}
        </p>
      </div>

      {/* Two Column Layout */}
      <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left Column - Send TD Message */}
        <div>
          <div className="bg-gray-900/80 border-2 border-cyan-500/30 rounded-xl p-6 shadow-[0_0_30px_rgba(6,182,212,0.2)]">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center">
                <Megaphone className="h-5 w-5 text-cyan-400" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-cyan-300">
                  Send TD Message
                </h2>
                <p className="text-gray-400 text-xs">
                  Appears in the &quot;From the TD&quot; tab
                </p>
              </div>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="mb-2">
                <button
                  type="button"
                  onClick={handleSpecialsClick}
                  disabled={isSubmitting}
                  className="px-3 py-1 text-xs font-medium bg-amber-600/80 text-white rounded-md hover:bg-amber-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed border border-amber-500"
                >
                  Specials
                </button>
              </div>
              <div className="mb-3">
                <textarea
                  ref={textareaRef}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Enter your message to players..."
                  rows={3}
                  className="w-full px-3 py-2 text-sm bg-gray-800 border-2 border-cyan-500/50 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-cyan-500 placeholder-gray-500 resize-none"
                  disabled={isSubmitting}
                />
                <div className="flex justify-between items-center mt-1">
                  <span
                    className={`text-xs ${isOverLimit ? "text-red-400" : "text-gray-500"}`}
                  >
                    {charCount} / {maxChars}
                  </span>
                  {isOverLimit && (
                    <span className="text-xs text-red-400">Too long</span>
                  )}
                </div>
              </div>

              {feedback && (
                <div
                  className={`mb-3 p-2 rounded-lg flex items-center gap-2 text-sm ${
                    feedback.type === "success"
                      ? "bg-green-500/20 border border-green-500/40 text-green-400"
                      : "bg-red-500/20 border border-red-500/40 text-red-400"
                  }`}
                >
                  {feedback.type === "success" ? (
                    <CheckCircle className="h-4 w-4" />
                  ) : (
                    <AlertCircle className="h-4 w-4" />
                  )}
                  <span>{feedback.text}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting || !message.trim() || isOverLimit}
                className="w-full px-4 py-3 text-base font-bold bg-cyan-600 text-white rounded-lg hover:bg-cyan-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed border-2 border-cyan-500 shadow-[0_0_15px_rgba(6,182,212,0.3)] flex items-center justify-center gap-2"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    Sending...
                  </>
                ) : (
                  <>
                    <Send className="h-5 w-5" />
                    Send to Feed
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Tips */}
          <div className="mt-4 bg-gray-800/50 border border-gray-700 rounded-xl p-4">
            <h3 className="text-sm font-semibold text-gray-300 mb-2">
              Admin Tips
            </h3>
            <ul className="space-y-1 text-gray-400 text-xs">
              <li>• Hover over messages to reveal the delete button</li>
              <li>• Only user messages and TD messages can be deleted</li>
              <li>• Knockouts and check-ins cannot be removed</li>
            </ul>
          </div>
          {/* Photo Upload */}
          <div className="mt-4 bg-gray-900/80 border-2 border-amber-500/30 rounded-xl p-6 shadow-[0_0_30px_rgba(245,158,11,0.2)]">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-amber-500/20 border border-amber-500/40 flex items-center justify-center">
                <Camera className="h-5 w-5 text-amber-400" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-amber-300">
                  Photo Upload
                </h2>
                <p className="text-gray-400 text-xs">
                  Share photos in the TD feed
                </p>
              </div>
            </div>

            {/* Photo Preview or Upload Button */}
            {photoPreview ? (
              <div className="relative mb-4">
                <Image
                  src={photoPreview}
                  alt="Preview"
                  width={400}
                  height={300}
                  className="w-full max-h-48 object-cover rounded-lg border border-amber-500/30"
                  unoptimized
                />
                <button
                  onClick={handleClearPhoto}
                  className="absolute top-2 right-2 p-1 bg-black/60 hover:bg-black/80 rounded-full text-white transition-colors"
                  title="Remove photo"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="mb-4">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp"
                  onChange={handlePhotoSelect}
                  className="hidden"
                  id="photo-upload"
                />
                <label
                  htmlFor="photo-upload"
                  className="flex flex-col items-center justify-center w-full h-32 border-2 border-dashed border-amber-500/40 rounded-lg cursor-pointer hover:border-amber-500/60 hover:bg-amber-500/5 transition-colors"
                >
                  <Upload className="h-8 w-8 text-amber-400/60 mb-2" />
                  <span className="text-sm text-amber-300/80">
                    Click to select a photo
                  </span>
                  <span className="text-xs text-gray-500 mt-1">
                    JPG, PNG, GIF, WebP (max 10MB)
                  </span>
                </label>
              </div>
            )}

            {/* Caption Input */}
            {selectedPhoto && (
              <div className="mb-4">
                <textarea
                  rows={1}
                  value={photoCaption}
                  onChange={(e) => setPhotoCaption(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                  placeholder="Add a caption (optional)"
                  className="w-full px-3 py-2 text-sm bg-gray-800 border-2 border-amber-500/50 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500 placeholder-gray-500 resize-none overflow-hidden"
                  maxLength={500}
                />
              </div>
            )}

            {/* Feedback */}
            {photoFeedback && (
              <div
                className={`mb-4 p-2 rounded-lg flex items-center gap-2 text-sm ${
                  photoFeedback.type === "success"
                    ? "bg-green-500/20 border border-green-500/40 text-green-400"
                    : "bg-red-500/20 border border-red-500/40 text-red-400"
                }`}
              >
                {photoFeedback.type === "success" ? (
                  <CheckCircle className="h-4 w-4" />
                ) : (
                  <AlertCircle className="h-4 w-4" />
                )}
                <span>{photoFeedback.text}</span>
              </div>
            )}

            {/* Upload Button */}
            <button
              onClick={handleUploadPhoto}
              disabled={!selectedPhoto || isUploadingPhoto}
              className="w-full px-4 py-3 text-base font-bold bg-amber-600 text-white rounded-lg hover:bg-amber-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed border-2 border-amber-500 shadow-[0_0_15px_rgba(245,158,11,0.3)] flex items-center justify-center gap-2"
            >
              {isUploadingPhoto ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Uploading...
                </>
              ) : (
                <>
                  <Upload className="h-5 w-5" />
                  Upload Photo
                </>
              )}
            </button>
          </div>

          {/* Special Hand Generator */}
          <div className="mt-4 bg-gray-900/80 border-2 border-purple-500/30 rounded-xl p-6 shadow-[0_0_30px_rgba(168,85,247,0.2)]">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-purple-500/20 border border-purple-500/40 flex items-center justify-center">
                <Sparkles className="h-5 w-5 text-purple-400" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-purple-300">
                  Special Hand Generator
                </h2>
                <p className="text-gray-400 text-xs">
                  Random hand from player favorites
                </p>
              </div>
            </div>

            <button
              onClick={handleGenerateSpecialHand}
              disabled={isGeneratingHand}
              className="w-full px-4 py-3 text-base font-bold bg-purple-600 text-white rounded-lg hover:bg-purple-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed border-2 border-purple-500 shadow-[0_0_15px_rgba(168,85,247,0.3)] flex items-center justify-center gap-2"
            >
              {isGeneratingHand ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Generating...
                </>
              ) : (
                <>
                  <Shuffle className="h-5 w-5" />
                  Generate Special Hand
                </>
              )}
            </button>

            {handError && (
              <div className="mt-3 p-3 rounded-lg bg-red-500/20 border border-red-500/40 text-red-400 text-sm flex items-center gap-2">
                <AlertCircle className="h-4 w-4" />
                <span>{handError}</span>
              </div>
            )}

            {specialHand && !handError && (
              <div className="mt-4 p-4 rounded-lg bg-purple-500/10 border border-purple-500/30">
                <div className="text-center">
                  <div className="text-2xl font-bold text-purple-200 mb-1">
                    {specialHand.hand}
                  </div>
                  <div className="text-sm text-gray-400">
                    {specialHand.playerName}&apos;s favorite
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const text = `Special hand: ${specialHand.hand}`;
                      setMessage(text);
                      setTimeout(() => {
                        if (textareaRef.current) {
                          textareaRef.current.focus();
                          textareaRef.current.setSelectionRange(
                            text.length,
                            text.length,
                          );
                        }
                      }, 0);
                    }}
                    className="mt-3 px-3 py-1 text-xs font-medium bg-amber-600/80 text-white rounded-md hover:bg-amber-500 transition-all border border-amber-500"
                  >
                    Post this as special hand
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Bounty Randomizer */}
          <div className="mt-4 bg-gray-900/80 border-2 border-rose-500/30 rounded-xl p-6 shadow-[0_0_30px_rgba(244,63,94,0.2)]">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-rose-500/20 border border-rose-500/40 flex items-center justify-center">
                <Target className="h-5 w-5 text-rose-400" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-rose-300">
                  Bounty Randomizer
                </h2>
                <p className="text-gray-400 text-xs">
                  Random player from checked-in players
                </p>
              </div>
            </div>

            <button
              onClick={handleGenerateBounty}
              disabled={isGeneratingBounty}
              className="w-full px-4 py-3 text-base font-bold bg-rose-600 text-white rounded-lg hover:bg-rose-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed border-2 border-rose-500 shadow-[0_0_15px_rgba(244,63,94,0.3)] flex items-center justify-center gap-2"
            >
              {isGeneratingBounty ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Selecting...
                </>
              ) : (
                <>
                  <Shuffle className="h-5 w-5" />
                  Pick Random Bounty
                </>
              )}
            </button>

            {bountyError && (
              <div className="mt-3 p-3 rounded-lg bg-red-500/20 border border-red-500/40 text-red-400 text-sm flex items-center gap-2">
                <AlertCircle className="h-4 w-4" />
                <span>{bountyError}</span>
              </div>
            )}

            {bountyPlayer && !bountyError && (
              <div className="mt-4 p-4 rounded-lg bg-rose-500/10 border border-rose-500/30">
                <div className="text-center">
                  <div className="text-2xl font-bold text-rose-200 mb-1">
                    {bountyPlayer}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const text = `Bounty: ${bountyPlayer}. Knock out this player before break and receive 10K chips`;
                      setMessage(text);
                      setTimeout(() => {
                        if (textareaRef.current) {
                          textareaRef.current.focus();
                          textareaRef.current.setSelectionRange(
                            text.length,
                            text.length,
                          );
                        }
                      }, 0);
                    }}
                    className="mt-3 px-3 py-1 text-xs font-medium bg-amber-600/80 text-white rounded-md hover:bg-amber-500 transition-all border border-amber-500"
                  >
                    Post this as bounty
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* TV Screen Modules */}
          <div className="mt-4 bg-gray-900/80 border-2 border-emerald-500/30 rounded-xl p-6 shadow-[0_0_30px_rgba(16,185,129,0.2)]">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center">
                <Tv className="h-5 w-5 text-emerald-400" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-emerald-300">
                  TV Screen Modules
                </h2>
                <p className="text-gray-400 text-xs">
                  Choose which slides the TV screen shows for this game
                </p>
              </div>
            </div>

            {featuredSettings.isLoading ? (
              <div className="flex items-center justify-center py-4">
                <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
              </div>
            ) : (
              <div className="space-y-3">
                {/* Other Active Games Toggle */}
                <div className="flex items-center justify-between p-3 bg-gray-800/50 rounded-lg border border-gray-700">
                  <div className="flex-1">
                    <div className="text-sm font-medium text-gray-200">
                      Other Active Games
                    </div>
                    <div className="text-xs text-gray-500">
                      Show stats from other games in this league
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {!featuredSettings.isDefaultOtherActiveGames && (
                      <button
                        onClick={() => handleResetToDefault("otherActiveGames")}
                        disabled={isUpdatingFeatured}
                        className="text-xs text-gray-400 hover:text-emerald-400 transition-colors"
                        title="Reset to league default"
                      >
                        Reset
                      </button>
                    )}
                    <button
                      onClick={() =>
                        handleToggleFeaturedModule(
                          "otherActiveGames",
                          !featuredSettings.otherActiveGames
                        )
                      }
                      disabled={isUpdatingFeatured}
                      className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 focus:ring-offset-gray-900 disabled:opacity-50 disabled:cursor-not-allowed ${
                        featuredSettings.otherActiveGames
                          ? "bg-emerald-500"
                          : "bg-gray-600"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          featuredSettings.otherActiveGames
                            ? "translate-x-5"
                            : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Recent Badges Toggle */}
                <div className="flex items-center justify-between p-3 bg-gray-800/50 rounded-lg border border-gray-700">
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <Award className="h-4 w-4 text-purple-400" />
                      <span className="text-sm font-medium text-gray-200">
                        Recent Badges
                      </span>
                    </div>
                    <div className="text-xs text-gray-500">
                      {featuredSettings.badgesEnabled
                        ? "Celebrate recent badge winners in your league"
                        : "Badges are switched off for this league"}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {!featuredSettings.isDefaultRecentBadges && (
                      <button
                        onClick={() => handleResetToDefault("recentBadges")}
                        disabled={isUpdatingFeatured}
                        className="text-xs text-gray-400 hover:text-emerald-400 transition-colors"
                        title="Reset to league default"
                      >
                        Reset
                      </button>
                    )}
                    <button
                      onClick={() =>
                        handleToggleFeaturedModule(
                          "recentBadges",
                          !featuredSettings.recentBadges
                        )
                      }
                      disabled={isUpdatingFeatured || !featuredSettings.badgesEnabled}
                      className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-purple-500 focus:ring-offset-2 focus:ring-offset-gray-900 disabled:opacity-50 disabled:cursor-not-allowed ${
                        featuredSettings.recentBadges
                          ? "bg-purple-500"
                          : "bg-gray-600"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          featuredSettings.recentBadges
                            ? "translate-x-5"
                            : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Status indicator */}
                <div className="text-xs text-center">
                  {featuredSettings.isDefaultOtherActiveGames && featuredSettings.isDefaultRecentBadges ? (
                    <span className="text-gray-500">
                      Using league default settings
                    </span>
                  ) : (
                    <span className="text-emerald-400/70">
                      Custom settings for this game
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column - Feed with Admin Controls */}
        <div>
          <TournamentFeed
            tournamentId={currentDraft.id}
            maxHeight="calc(100vh - 220px)"
            showInput={false}
            isAdmin={true}
            totalPlayers={currentDraft.player_count}
            startPoints={currentDraft.start_points}
          />
        </div>
      </div>
    </div>
  );
}
