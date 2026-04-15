"use client";

import { cn } from "@/lib/utils";
import type { DateRange, DateRangePreset } from "@/lib/types";

const PRESETS: { key: DateRangePreset; label: string }[] = [
  { key: "7d", label: "7D" },
  { key: "30d", label: "30D" },
  { key: "90d", label: "90D" },
  { key: "ytd", label: "YTD" },
  { key: "all", label: "All" },
];

interface DateRangePickerProps {
  preset: DateRangePreset | null;
  dateRange: DateRange | null;
  onPresetChange: (preset: DateRangePreset) => void;
  onCustomRangeChange: (range: DateRange) => void;
}

export function DateRangePicker({
  preset,
  dateRange,
  onPresetChange,
  onCustomRangeChange,
}: DateRangePickerProps) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <div className="flex gap-1">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            onClick={() => onPresetChange(p.key)}
            className={cn(
              "px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
              preset === p.key
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground bg-secondary/50 hover:bg-secondary"
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
      {/* Custom date inputs -- hidden on mobile for space */}
      <div className="hidden sm:flex items-center gap-1.5 text-xs">
        <input
          type="date"
          value={dateRange?.start ?? ""}
          onChange={(e) => {
            const val = e.target.value;
            if (val) {
              onCustomRangeChange({
                start: val,
                end: dateRange?.end ?? val,
              });
            }
          }}
          className="bg-secondary/50 border border-border rounded-md px-2 py-1 text-xs text-foreground [color-scheme:dark]"
        />
        <span className="text-muted-foreground">to</span>
        <input
          type="date"
          value={dateRange?.end ?? ""}
          onChange={(e) => {
            const val = e.target.value;
            if (val) {
              onCustomRangeChange({
                start: dateRange?.start ?? val,
                end: val,
              });
            }
          }}
          className="bg-secondary/50 border border-border rounded-md px-2 py-1 text-xs text-foreground [color-scheme:dark]"
        />
      </div>
    </div>
  );
}
