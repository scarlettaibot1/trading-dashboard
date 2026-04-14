"use client";

import { cn } from "@/lib/utils";
import { BOT_COLORS, BOT_LABELS } from "@/lib/constants";

const FILTERS = [
  { key: "all", label: "All", color: BOT_COLORS.combined },
  { key: "scalping", label: BOT_LABELS.scalping, color: BOT_COLORS.scalping },
  { key: "swing", label: BOT_LABELS.swing, color: BOT_COLORS.swing },
  { key: "intraday", label: BOT_LABELS.intraday, color: BOT_COLORS.intraday },
] as const;

export function BotFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (bot: string) => void;
}) {
  return (
    <div className="flex gap-1.5">
      {FILTERS.map((f) => {
        const isActive = value === f.key;
        return (
          <button
            key={f.key}
            onClick={() => onChange(f.key)}
            className={cn(
              "px-3 py-1.5 rounded-md text-xs font-medium transition-colors",
              isActive
                ? "text-white"
                : "text-muted-foreground hover:text-foreground bg-secondary/50 hover:bg-secondary"
            )}
            style={isActive ? { backgroundColor: f.color, opacity: 0.9 } : undefined}
          >
            {f.label}
          </button>
        );
      })}
    </div>
  );
}
