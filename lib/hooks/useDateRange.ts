"use client";

import { useState, useMemo } from "react";
import { subDays, startOfYear, format } from "date-fns";
import type { DateRange, DateRangePreset } from "@/lib/types";

function getPresetRange(preset: DateRangePreset): DateRange | null {
  if (preset === "all") return null;
  const today = new Date();
  const end = format(today, "yyyy-MM-dd");
  let start: string;
  switch (preset) {
    case "7d":
      start = format(subDays(today, 7), "yyyy-MM-dd");
      break;
    case "30d":
      start = format(subDays(today, 30), "yyyy-MM-dd");
      break;
    case "90d":
      start = format(subDays(today, 90), "yyyy-MM-dd");
      break;
    case "ytd":
      start = format(startOfYear(today), "yyyy-MM-dd");
      break;
  }
  return { start, end };
}

export function useDateRange(defaultPreset: DateRangePreset = "all") {
  const [preset, setPreset] = useState<DateRangePreset>(defaultPreset);
  const [customRange, setCustomRange] = useState<DateRange | null>(null);

  const dateRange = useMemo(() => {
    if (customRange) return customRange;
    return getPresetRange(preset);
  }, [preset, customRange]);

  function handlePreset(p: DateRangePreset) {
    setPreset(p);
    setCustomRange(null);
  }

  function handleCustomRange(range: DateRange) {
    // Handle edge case: if start > end, swap them
    if (range.start > range.end) {
      setCustomRange({ start: range.end, end: range.start });
    } else {
      setCustomRange(range);
    }
    setPreset("all"); // deselect preset pills
  }

  return {
    dateRange,
    preset: customRange ? null : preset,
    setPreset: handlePreset,
    setCustomRange: handleCustomRange,
    // Convenience for Convex query args
    startDate: dateRange?.start,
    endDate: dateRange?.end,
  };
}
