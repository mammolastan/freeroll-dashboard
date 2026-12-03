// components/PlayerCheckIn/ArrivalStatusSelector.tsx

"use client";

import React, { useEffect, useRef, useState, useLayoutEffect } from "react";
import { MapPin, Navigation } from "lucide-react";
import "./ArrivalStatusSelector.css";

export type ArrivalStatus = "already_here" | "omw";

interface ArrivalStatusSelectorProps {
  onSelect: (status: ArrivalStatus | null) => void;
  onClose: () => void;
  anchorRef?: React.RefObject<HTMLButtonElement | null>;
}

export function ArrivalStatusSelector({
  onSelect,
  onClose,
  anchorRef,
}: ArrivalStatusSelectorProps) {
  const popupRef = useRef<HTMLDivElement>(null);
  const [mobilePosition, setMobilePosition] = useState<{ top: number } | null>(null);

  // On mobile, use fixed positioning centered in viewport
  useLayoutEffect(() => {
    const isMobile = window.innerWidth <= 640;
    if (!isMobile || !anchorRef?.current) return;

    const buttonRect = anchorRef.current.getBoundingClientRect();
    // Position below the button
    setMobilePosition({ top: buttonRect.bottom + 12 });
  }, [anchorRef]);

  // Handle click outside to close (and complete check-in with null status)
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        popupRef.current &&
        !popupRef.current.contains(event.target as Node) &&
        anchorRef?.current &&
        !anchorRef.current.contains(event.target as Node)
      ) {
        onSelect(null);
      }
    }

    // Handle escape key
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onSelect(null);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [onSelect, anchorRef]);

  // Use fixed positioning on mobile, absolute on desktop
  const isMobilePositioned = mobilePosition !== null;

  return (
    <div
      ref={popupRef}
      className={
        isMobilePositioned
          ? "arrival-selector-popup fixed left-1/2 z-50"
          : "arrival-selector-popup absolute top-full left-1/2 mt-3 z-50"
      }
      style={isMobilePositioned ? { top: mobilePosition.top } : undefined}
    >
      {/* Arrow - hide on mobile since popup is viewport-centered */}
      {!isMobilePositioned && (
        <div className="arrival-selector-arrow absolute left-1/2 -top-2 w-4 h-4 bg-gray-800" />
      )}
      <div className="bg-gray-800 rounded-xl shadow-xl p-4">
        <div className="flex gap-3">
          <button
            onClick={() => onSelect("already_here")}
            className="arrival-selector-btn flex flex-col items-center gap-2 px-5 py-3 bg-green-600/20 hover:bg-green-600/40 border border-green-500/50 hover:border-green-400 rounded-lg group"
          >
            <MapPin className="w-6 h-6 text-green-400 group-hover:text-green-300" />
            <span className="text-green-300 text-sm font-medium whitespace-nowrap">
              Already Here
            </span>
          </button>
          <button
            onClick={() => onSelect("omw")}
            className="arrival-selector-btn flex flex-col items-center gap-2 px-5 py-3 bg-amber-600/20 hover:bg-amber-600/40 border border-amber-500/50 hover:border-amber-400 rounded-lg group"
          >
            <Navigation className="w-6 h-6 text-amber-400 group-hover:text-amber-300" />
            <span className="text-amber-300 text-sm font-medium whitespace-nowrap">
              On My Way
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
