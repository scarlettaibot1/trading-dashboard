import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Run at 1:30 PM PT (4:30 PM ET = 20:30 UTC) — 15 min after market close
crons.daily(
  "recalculate daily snapshots",
  { hourUTC: 20, minuteUTC: 30 },
  internal.snapshots.recalculateToday
);

// Phase 5: Expire stale pending suggestions daily at 6 AM PT (13:00 UTC)
crons.daily(
  "expire stale suggestions",
  { hourUTC: 13, minuteUTC: 0 },
  internal.botSuggestions.expireStale
);

// NOTE: Journal/incident ingestion runs locally via launchd (reads local markdown files).
// Schedule: 1:50 PM PT daily (after journal generation at 1:45 PM PT).
// See: scripts/com.trading-dashboard.sync-journals.plist

export default crons;
