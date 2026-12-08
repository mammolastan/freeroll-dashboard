"use client";

import { useState, useRef, useEffect } from "react";
import { ChevronLeft, X, Calendar } from "lucide-react";

const MONTHS = [
  { value: "01", label: "Jan", full: "January" },
  { value: "02", label: "Feb", full: "February" },
  { value: "03", label: "Mar", full: "March" },
  { value: "04", label: "Apr", full: "April" },
  { value: "05", label: "May", full: "May" },
  { value: "06", label: "Jun", full: "June" },
  { value: "07", label: "Jul", full: "July" },
  { value: "08", label: "Aug", full: "August" },
  { value: "09", label: "Sep", full: "September" },
  { value: "10", label: "Oct", full: "October" },
  { value: "11", label: "Nov", full: "November" },
  { value: "12", label: "Dec", full: "December" },
];

function getDaysInMonth(month: string): number {
  switch (month) {
    case "02":
      return 29; // Allow Feb 29 for leap year birthdays
    case "04":
    case "06":
    case "09":
    case "11":
      return 30;
    default:
      return 31;
  }
}

interface BirthdayPickerProps {
  month: string;
  day: string;
  onMonthChange: (month: string) => void;
  onDayChange: (day: string) => void;
}

export default function BirthdayPicker({
  month,
  day,
  onMonthChange,
  onDayChange,
}: BirthdayPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [view, setView] = useState<"month" | "day">("month");
  const [selectedMonth, setSelectedMonth] = useState(month);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setView("month");
      }
    }

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [isOpen]);

  // Sync selectedMonth with prop when picker opens
  useEffect(() => {
    if (isOpen && month) {
      setSelectedMonth(month);
      setView("day");
    } else if (isOpen) {
      setView("month");
    }
  }, [isOpen, month]);

  const handleMonthSelect = (monthValue: string) => {
    setSelectedMonth(monthValue);
    setView("day");
  };

  const handleDaySelect = (dayValue: string) => {
    onMonthChange(selectedMonth);
    onDayChange(dayValue);
    setIsOpen(false);
    setView("month");
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onMonthChange("");
    onDayChange("");
    setSelectedMonth("");
    setIsOpen(false);
    setView("month");
  };

  const handleBack = () => {
    setView("month");
  };

  const getDisplayValue = () => {
    if (month && day) {
      const monthObj = MONTHS.find((m) => m.value === month);
      return `${monthObj?.full} ${parseInt(day, 10)}`;
    }
    return "";
  };

  const displayValue = getDisplayValue();
  const daysInMonth = selectedMonth ? getDaysInMonth(selectedMonth) : 31;
  const selectedMonthObj = MONTHS.find((m) => m.value === selectedMonth);

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full px-3 py-2 border border-gray-300 rounded-md text-left text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white flex items-center justify-between"
      >
        <span className={displayValue ? "text-gray-900" : "text-gray-400"}>
          {displayValue || "Select birthday"}
        </span>
        <div className="flex items-center gap-1">
          {displayValue && (
            <button
              type="button"
              onClick={handleClear}
              className="p-1 hover:bg-gray-100 rounded text-gray-400 hover:text-gray-600"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <Calendar className="w-4 h-4 text-gray-400" />
        </div>
      </button>

      {/* Dropdown */}
      {isOpen && (
        <div className="absolute z-50 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden">
          {view === "month" ? (
            /* Month Grid */
            <div className="p-3">
              <div className="text-sm font-medium text-gray-700 mb-2 text-center">
                Select Month
              </div>
              <div className="grid grid-cols-3 gap-2">
                {MONTHS.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => handleMonthSelect(m.value)}
                    className={`px-3 py-2 text-sm rounded-md transition-colors ${
                      month === m.value
                        ? "bg-blue-600 text-white"
                        : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* Day Grid */
            <div className="p-3">
              <div className="flex items-center mb-2">
                <button
                  type="button"
                  onClick={handleBack}
                  className="p-1 hover:bg-gray-100 rounded text-gray-500 hover:text-gray-700"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex-1 text-sm font-medium text-gray-700 text-center">
                  {selectedMonthObj?.full}
                </div>
                <div className="w-6" /> {/* Spacer for centering */}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: daysInMonth }, (_, i) => {
                  const dayValue = (i + 1).toString().padStart(2, "0");
                  const isSelected = month === selectedMonth && day === dayValue;
                  return (
                    <button
                      key={dayValue}
                      type="button"
                      onClick={() => handleDaySelect(dayValue)}
                      className={`w-8 h-8 text-sm rounded-md transition-colors ${
                        isSelected
                          ? "bg-blue-600 text-white"
                          : "text-gray-700 hover:bg-gray-100"
                      }`}
                    >
                      {i + 1}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
