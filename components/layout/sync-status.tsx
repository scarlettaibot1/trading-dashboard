"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { formatDistanceToNow } from "date-fns";

export function SyncStatus() {
  const syncState = useQuery(api.syncState.getStatus, {});

  if (!syncState || syncState.length === 0) {
    return (
      <div className="px-4 py-3 border-t border-border">
        <div className="flex items-center gap-2">
          <div className="size-1.5 rounded-full bg-zinc-500" />
          <p className="text-[10px] text-muted-foreground">No sync data</p>
        </div>
      </div>
    );
  }

  // Find the most recent sync across all bots
  const latest = syncState.reduce((a, b) =>
    a.lastSyncAt > b.lastSyncAt ? a : b
  );

  let timeAgo: string;
  try {
    timeAgo = formatDistanceToNow(new Date(latest.lastSyncAt), {
      addSuffix: true,
    });
  } catch {
    timeAgo = "unknown";
  }

  // Show green dot if synced within last 30 minutes, amber within 2 hours, red otherwise
  const syncAgeMs = Date.now() - new Date(latest.lastSyncAt).getTime();
  const dotColor =
    syncAgeMs < 30 * 60 * 1000
      ? "bg-green-400"
      : syncAgeMs < 2 * 60 * 60 * 1000
        ? "bg-amber-400"
        : "bg-red-400";
  const pulseClass = syncAgeMs < 30 * 60 * 1000 ? "animate-pulse" : "";

  return (
    <div className="px-4 py-3 border-t border-border">
      <div className="flex items-center gap-2">
        <div className={`size-1.5 rounded-full ${dotColor} ${pulseClass}`} />
        <p className="text-[10px] text-muted-foreground">
          Synced {timeAgo}
        </p>
      </div>
    </div>
  );
}
