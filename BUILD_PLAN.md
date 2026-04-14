# Trading Bot Performance Dashboard — Build Plan

**Project:** Personal trading dashboard for 3 algo trading bots (Alpaca paper trading)
**Stack:** Next.js 15 (App Router) + Convex + Vercel + Tailwind CSS v4
**Repo:** `trading-dashboard` under GitHub user `scarlettaibot1`
**Target:** Dark-themed, mobile-first, real-time, professional-grade

---

## 1. Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│  MacBook Pro M1 (where bots run)                            │
│                                                             │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐                  │
│  │ Scalping  │  │  Swing   │  │ Intraday │   3 bots         │
│  │   Bot     │  │   Bot    │  │   Bot    │                  │
│  └────┬──────┘  └────┬─────┘  └────┬─────┘                  │
│       │              │              │                        │
│       ▼              ▼              ▼                        │
│  logs/trades_YYYYMMDD.json  (one file per bot per day)      │
│  state/peak_equity.json                                     │
│  state/position_registry.json                               │
│                                                             │
│  ┌──────────────────────────────────┐                       │
│  │  sync-to-convex.ts               │  ← runs via cron     │
│  │  (Node.js script)                │    every 5 min during │
│  │  - reads JSON logs               │    market hours,      │
│  │  - deduplicates                  │    once at EOD        │
│  │  - pushes to Convex              │                       │
│  └──────────────┬───────────────────┘                       │
└─────────────────┼───────────────────────────────────────────┘
                  │ HTTPS (Convex client)
                  ▼
┌─────────────────────────────────────────────────────────────┐
│  Convex (Real-time Database)                                │
│  - trades table                                             │
│  - daily_snapshots table                                    │
│  - botJournals table (Phase 3) ✅                           │
│  - botIncidents table (Phase 3) ✅                          │
│  Convex Functions:                                          │
│  - mutations: upsertTrade, upsertSnapshot, etc.             │
│  - queries: getTrades, getSnapshots, getStrategyStats, etc. │
│  - cron: recalcDailySnapshot (runs at 4:15 PM ET / 1:15 PT)│
└──────────────────┬──────────────────────────────────────────┘
                   │ Real-time subscriptions
                   ▼
┌─────────────────────────────────────────────────────────────┐
│  Next.js Dashboard (Vercel)                                 │
│  - Dark theme, responsive                                   │
│  - Real-time updates via Convex React hooks                 │
│  - Recharts for visualizations                              │
│  - shadcn/ui components                                     │
└─────────────────────────────────────────────────────────────┘
```

### Key Design Decisions

1. **Recharts** for charts — best React integration, good dark theme support, easy customization, active maintenance. Lightweight Charts (TradingView) is overkill for this use case and harder to integrate with React state.
2. **shadcn/ui** for UI components — Tailwind-native, dark mode built-in, professional look, tree-shakeable (only import what you use).
3. **Convex cron** for daily snapshot recalculation — runs server-side at market close, no dependency on the MacBook being online.
4. **Local cron (launchd)** for syncing trade logs — because the logs live on the MacBook, the sync script must run locally.
5. **All times stored in UTC** in the database. Display conversion to PT in the UI. Bot timestamps are PT (America/Los_Angeles) and get converted to UTC on ingestion.

---

## 2. Convex Schema

### File: `convex/schema.ts`

```typescript
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // Every individual trade from all bots
  trades: defineTable({
    // Core fields from bot logs
    action: v.string(),        // "BUY" | "SELL"
    symbol: v.string(),        // "NVDA", "AAPL", etc.
    qty: v.number(),           // quantity
    price: v.number(),         // fill price
    reason: v.string(),        // strategy reason text
    strategy: v.string(),      // "VWAPBounce", "MomentumScalp", etc.
    fillStatus: v.string(),    // "OrderStatus.FILLED", etc.
    timestamp: v.string(),     // ISO 8601 UTC string
    
    // Enrichment fields (added by sync script)
    bot: v.string(),           // "scalping" | "swing" | "intraday"
    date: v.string(),          // "2026-03-20" (trade date in ET for market-day grouping)
    pnl: v.optional(v.number()), // realized P&L (only on sells)
    
    // Dedup key
    tradeKey: v.string(),      // `${bot}_${timestamp}_${symbol}_${action}` — unique per trade
  })
    .index("by_tradeKey", ["tradeKey"])
    .index("by_date", ["date"])
    .index("by_bot", ["bot"])
    .index("by_strategy", ["strategy"])
    .index("by_symbol", ["symbol"])
    .index("by_bot_date", ["bot", "date"])
    .index("by_bot_strategy", ["bot", "strategy"]),

  // Daily equity snapshots per bot
  dailySnapshots: defineTable({
    bot: v.string(),           // "scalping" | "swing" | "intraday"
    date: v.string(),          // "2026-03-20" (market date in ET)
    equity: v.number(),        // end-of-day equity value
    dayPnl: v.number(),        // realized P&L for the day
    tradeCount: v.number(),    // number of trades that day
    winCount: v.number(),      // trades with pnl > 0
    lossCount: v.number(),     // trades with pnl <= 0
    openPositions: v.optional(v.number()), // number of open positions at EOD
  })
    .index("by_bot_date", ["bot", "date"])
    .index("by_date", ["date"]),

  // Combined daily snapshot (all bots aggregated)
  dailyAggregate: defineTable({
    date: v.string(),          // "2026-03-20"
    totalEquity: v.number(),   // sum of all bot equities
    totalPnl: v.number(),      // sum of all bot P&Ls for the day
    totalTrades: v.number(),
    totalWins: v.number(),
    totalLosses: v.number(),
  })
    .index("by_date", ["date"]),

  // Sync state tracking
  syncState: defineTable({
    bot: v.string(),
    lastSyncedFile: v.string(),     // last file name processed
    lastSyncedTimestamp: v.string(), // last trade timestamp processed
    lastSyncAt: v.string(),         // when the sync ran
  })
    .index("by_bot", ["bot"]),

  // ── Phase 2 tables ──

  // Notes & learnings log
  notes: defineTable({
    timestamp: v.string(),
    content: v.string(),
    tags: v.optional(v.array(v.string())), // ["strategy-change", "risk", "bug-fix"]
    relatedStrategy: v.optional(v.string()),
    relatedBot: v.optional(v.string()),
  })
    .index("by_timestamp", ["timestamp"]),

  // Blocked trades / alerts
  alerts: defineTable({
    timestamp: v.string(),
    type: v.string(),          // "blocked_trade" | "hard_stop" | "exposure_limit"
    bot: v.string(),
    details: v.string(),
    symbol: v.optional(v.string()),
    strategy: v.optional(v.string()),
  })
    .index("by_timestamp", ["timestamp"])
    .index("by_bot", ["bot"])
    .index("by_type", ["type"]),
});
```

---

## 3. Data Pipeline Design

### 3.1 Sync Script: `scripts/sync-to-convex.ts`

Lives in the dashboard repo. Runs locally on the MacBook via launchd.

**Logic:**
1. For each bot (`scalping`, `swing`, `intraday`):
   a. Read the bot's log directory to find all `trades_YYYYMMDD.json` files
   b. Query Convex `syncState` for this bot's `lastSyncedTimestamp`
   c. For each file (in chronological order):
      - Parse JSON (array of trade objects)
      - Filter to trades with timestamp > lastSyncedTimestamp
      - Generate `tradeKey` for each: `${bot}_${timestamp}_${symbol}_${action}`
      - Convert timestamp from PT to UTC
      - Derive `date` field (market date in ET — if trade is before 4 PM ET, it's that date; after 4 PM ET, it's next trading day)
      - Batch upsert to Convex (50 trades per mutation call to stay under limits)
   d. Update `syncState` with latest timestamp

**Bot-to-directory mapping** (configured in `scripts/sync-config.json`):
```json
{
  "bots": {
    "scalping": {
      "logDir": "/Users/kade/trading/scalping-bot/logs",
      "strategies": ["MomentumScalp", "IntradayMR"]
    },
    "swing": {
      "logDir": "/Users/kade/trading/swing-bot/logs",
      "strategies": ["MeanReversion", "LeveragedSwing"]
    },
    "intraday": {
      "logDir": "/Users/kade/trading/intraday-bot/logs",
      "strategies": ["ORB", "VWAPBounce"]
    }
  }
}
```

> **NOTE:** The exact log directory paths need to be confirmed with Quaid before building. The above are reasonable guesses.

**Error handling:**
- If a JSON file is malformed: log the error, skip the file, continue with next file. Store the error in a local `sync-errors.log`.
- If Convex is unreachable: retry 3 times with exponential backoff (1s, 5s, 15s). If still failing, log error and exit with code 1 (launchd will retry next cycle).
- If a trade has no `strategy` field: infer from the bot name and `reason` text if possible, otherwise tag as `"Unknown"`.
- If a trade has no `timestamp`: skip it, log warning.

### 3.2 Local Cron (launchd plist)

**File:** `scripts/com.trading-dashboard.sync.plist`

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.trading-dashboard.sync</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/npx</string>
    <string>tsx</string>
    <string>/Users/kade/repos/trading-dashboard/scripts/sync-to-convex.ts</string>
  </array>
  <key>StartInterval</key>
  <integer>300</integer><!-- every 5 minutes -->
  <key>StandardOutPath</key>
  <string>/Users/kade/.openclaw/workspace/logs/trading-sync.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/kade/.openclaw/workspace/logs/trading-sync-errors.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
</dict>
</plist>
```

Install: `launchctl load ~/Library/LaunchAgents/com.trading-dashboard.sync.plist`

### 3.3 Convex Cron: Daily Snapshot Recalculation

**File:** `convex/crons.ts`

```typescript
import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Run at 1:30 PM PT (4:30 PM ET) — 15 min after market close
// to ensure all trades for the day have been synced
crons.daily(
  "recalculate daily snapshots",
  { hourUTC: 20, minuteUTC: 30 }, // 1:30 PM PT = 20:30 UTC
  internal.snapshots.recalculateToday,
);

export default crons;
```

**File:** `convex/snapshots.ts` — `recalculateToday` internal mutation:
1. Get today's date in ET
2. For each bot, query all trades for today
3. Sum P&L, count wins/losses
4. Upsert into `dailySnapshots`
5. Aggregate across bots into `dailyAggregate`

---

## 4. Convex Functions (Full API)

### Queries (`convex/queries/`)

```typescript
// convex/trades.ts
export const list = query({
  args: {
    bot: v.optional(v.string()),
    strategy: v.optional(v.string()),
    symbol: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    limit: v.optional(v.number()),    // default 100
    cursor: v.optional(v.string()),   // pagination
  },
  handler: async (ctx, args) => { /* filter and return trades */ },
});

export const getByDate = query({
  args: { date: v.string() },
  handler: async (ctx, args) => { /* all trades for a specific date */ },
});

// convex/snapshots.ts
export const getEquityCurve = query({
  args: {
    bot: v.optional(v.string()),  // omit for combined
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => { /* return daily equity values */ },
});

export const getDailyPnl = query({
  args: {
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => { /* return daily P&L for calendar heatmap */ },
});

// convex/stats.ts
export const getStrategyStats = query({
  args: {
    bot: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // For each strategy, calculate:
    // - totalTrades, winCount, lossCount, winRate
    // - avgWin, avgLoss, profitFactor
    // - totalPnl
    // Returns array of strategy stat objects
  },
});

export const getKeyMetrics = query({
  args: {
    bot: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Calculate:
    // - totalEquity (latest snapshot)
    // - totalPnl (sum of all realized P&L)
    // - bestDay (highest daily P&L)
    // - worstDay (lowest daily P&L)
    // - maxDrawdown (peak-to-trough % decline)
    // - currentStreak (consecutive green/red days)
    // - sharpeRatio (annualized, if enough data: mean daily return / std dev * sqrt(252))
    // - totalTrades
    // - overallWinRate
  },
});

// convex/syncState.ts
export const getStatus = query({
  args: {},
  handler: async (ctx) => { /* return sync state for all bots */ },
});
```

### Mutations (`convex/`)

```typescript
// convex/trades.ts
export const upsertBatch = mutation({
  args: {
    trades: v.array(v.object({
      action: v.string(),
      symbol: v.string(),
      qty: v.number(),
      price: v.number(),
      reason: v.string(),
      strategy: v.string(),
      fillStatus: v.string(),
      timestamp: v.string(),
      bot: v.string(),
      date: v.string(),
      pnl: v.optional(v.number()),
      tradeKey: v.string(),
    })),
  },
  handler: async (ctx, args) => {
    for (const trade of args.trades) {
      // Check if tradeKey already exists
      const existing = await ctx.db
        .query("trades")
        .withIndex("by_tradeKey", (q) => q.eq("tradeKey", trade.tradeKey))
        .first();
      if (!existing) {
        await ctx.db.insert("trades", trade);
      }
    }
  },
});

// convex/syncState.ts
export const update = mutation({
  args: {
    bot: v.string(),
    lastSyncedFile: v.string(),
    lastSyncedTimestamp: v.string(),
    lastSyncAt: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("syncState")
      .withIndex("by_bot", (q) => q.eq("bot", args.bot))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, args);
    } else {
      await ctx.db.insert("syncState", args);
    }
  },
});

// convex/snapshots.ts
export const upsert = mutation({
  args: {
    bot: v.string(),
    date: v.string(),
    equity: v.number(),
    dayPnl: v.number(),
    tradeCount: v.number(),
    winCount: v.number(),
    lossCount: v.number(),
    openPositions: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("dailySnapshots")
      .withIndex("by_bot_date", (q) => q.eq("bot", args.bot).eq("date", args.date))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, args);
    } else {
      await ctx.db.insert("dailySnapshots", args);
    }
  },
});

// convex/snapshots.ts (internal, for cron)
export const recalculateToday = internalMutation({
  handler: async (ctx) => {
    const today = getTodayET(); // helper: current date in ET format "YYYY-MM-DD"
    const bots = ["scalping", "swing", "intraday"];
    
    let totalPnl = 0, totalTrades = 0, totalWins = 0, totalLosses = 0;
    
    for (const bot of bots) {
      const trades = await ctx.db
        .query("trades")
        .withIndex("by_bot_date", (q) => q.eq("bot", bot).eq("date", today))
        .collect();
      
      const sells = trades.filter(t => t.action === "SELL" && t.pnl !== undefined);
      const dayPnl = sells.reduce((sum, t) => sum + (t.pnl ?? 0), 0);
      const wins = sells.filter(t => (t.pnl ?? 0) > 0).length;
      const losses = sells.filter(t => (t.pnl ?? 0) <= 0).length;
      
      // Get previous day's equity to calculate today's
      const prevSnapshot = await ctx.db
        .query("dailySnapshots")
        .withIndex("by_bot_date", (q) => q.eq("bot", bot))
        .order("desc")
        .first();
      
      const prevEquity = prevSnapshot?.equity ?? 100000; // default starting equity for paper trading
      const equity = prevEquity + dayPnl;
      
      await upsertSnapshot(ctx, { bot, date: today, equity, dayPnl, tradeCount: trades.length, winCount: wins, lossCount: losses });
      
      totalPnl += dayPnl;
      totalTrades += trades.length;
      totalWins += wins;
      totalLosses += losses;
    }
    
    // Upsert aggregate
    const prevAgg = await ctx.db.query("dailyAggregate").withIndex("by_date").order("desc").first();
    const prevTotalEquity = prevAgg?.totalEquity ?? 300000;
    
    await upsertAggregate(ctx, {
      date: today,
      totalEquity: prevTotalEquity + totalPnl,
      totalPnl,
      totalTrades,
      totalWins,
      totalLosses,
    });
  },
});
```

---

## 5. Folder Structure

```
trading-dashboard/
├── app/
│   ├── layout.tsx              # Root layout (dark theme, sidebar, mobile nav)
│   ├── page.tsx                # Dashboard home (overview)
│   ├── globals.css             # Tailwind imports + custom dark theme vars
│   ├── trades/
│   │   └── page.tsx            # Trade history table
│   ├── strategies/
│   │   └── page.tsx            # Per-strategy performance
│   ├── calendar/
│   │   └── page.tsx            # P&L calendar heatmap
│   └── settings/
│       └── page.tsx            # Sync status, bot config (Phase 2)
├── components/
│   ├── layout/
│   │   ├── Sidebar.tsx         # Desktop sidebar nav
│   │   ├── MobileNav.tsx       # Bottom tab bar for mobile
│   │   ├── Header.tsx          # Top bar with bot selector + date range
│   │   └── BotSelector.tsx     # Dropdown/tabs: All / Scalping / Swing / Intraday
│   ├── dashboard/
│   │   ├── MetricsCards.tsx     # Key metrics row (equity, P&L, drawdown, etc.)
│   │   ├── EquityCurve.tsx     # Line chart — equity over time
│   │   ├── DailyPnlChart.tsx   # Bar chart — daily P&L
│   │   └── RecentTrades.tsx    # Last 10 trades mini-table
│   ├── trades/
│   │   ├── TradeTable.tsx      # Full trade history table
│   │   ├── TradeFilters.tsx    # Filter controls (bot, strategy, symbol, date range)
│   │   └── TradeRow.tsx        # Single trade row component
│   ├── strategies/
│   │   ├── StrategyTable.tsx   # Stats table for all strategies
│   │   └── StrategyBarChart.tsx # Bar chart comparing strategies
│   ├── calendar/
│   │   └── PnlCalendar.tsx     # Calendar heatmap component
│   └── ui/                     # shadcn/ui components (auto-generated)
│       ├── button.tsx
│       ├── card.tsx
│       ├── table.tsx
│       ├── select.tsx
│       ├── input.tsx
│       ├── badge.tsx
│       ├── skeleton.tsx
│       └── ...
├── lib/
│   ├── utils.ts                # cn() helper, formatCurrency, formatDate
│   ├── constants.ts            # Bot names, strategy names, colors
│   └── hooks/
│       ├── useBotFilter.ts     # Shared bot filter state
│       └── useDateRange.ts     # Shared date range state
├── convex/
│   ├── schema.ts               # Database schema (see above)
│   ├── trades.ts               # Trade queries + mutations
│   ├── snapshots.ts            # Snapshot queries + mutations + recalc
│   ├── stats.ts                # Strategy stats + key metrics queries
│   ├── syncState.ts            # Sync state tracking
│   ├── crons.ts                # Scheduled jobs
│   ├── botJournals.ts          # Phase 3: journal queries + mutations
│   └── botIncidents.ts         # Phase 3: incident queries + mutations
├── scripts/
│   ├── sync-to-convex.ts       # Main sync script
│   ├── sync-config.json        # Bot directory mapping
│   ├── backfill.ts             # One-time import of historical trades
│   ├── seed-snapshots.ts       # Generate initial equity snapshots from trade history
│   └── com.trading-dashboard.sync.plist  # launchd config
├── public/
│   └── favicon.ico
├── tailwind.config.ts
├── next.config.ts
├── convex.json                 # Convex project config (NOT the kanban one — new project)
├── package.json
├── tsconfig.json
└── README.md
```

---

## 6. Page Layouts & UI Wireframes

### Color Palette (Dark Theme)

```typescript
// lib/constants.ts
export const COLORS = {
  bg: {
    primary: "#0a0a0f",       // near-black background
    card: "#12121a",          // card background
    cardHover: "#1a1a28",     // card hover
    sidebar: "#0e0e16",       // sidebar
  },
  text: {
    primary: "#e4e4ef",       // main text
    secondary: "#8888a0",     // muted text
    accent: "#a78bfa",        // violet accent
  },
  chart: {
    green: "#22c55e",         // profit / positive
    red: "#ef4444",           // loss / negative
    neutral: "#64748b",       // neutral/zero
  },
  bot: {
    scalping: "#f59e0b",      // amber
    swing: "#3b82f6",         // blue
    intraday: "#8b5cf6",      // violet
  },
  strategy: {
    MomentumScalp: "#f59e0b",
    IntradayMR: "#fbbf24",
    MeanReversion: "#3b82f6",
    LeveragedSwing: "#60a5fa",
    ORB: "#8b5cf6",
    VWAPBounce: "#a78bfa",
  },
};
```

### 6.1 Dashboard Home (`/`)

```
┌─────────────────────────────────────────────────────────────────┐
│ ┌──────┐                                                        │
│ │ LOGO │  Trading Dashboard           [All ▾] [Last 30 days ▾]  │
│ └──────┘                                                        │
├──────────┬──────────────────────────────────────────────────────┤
│          │                                                      │
│ Overview │  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐    │
│ Trades   │  │ Total   │ │Total P&L│ │ Max     │ │ Win     │    │
│ Strategy │  │ Equity  │ │+$4,230  │ │Drawdown │ │ Rate    │    │
│ Calendar │  │$304,230 │ │▲ 1.4%   │ │ -2.1%   │ │ 62.3%   │    │
│          │  └─────────┘ └─────────┘ └─────────┘ └─────────┘    │
│          │                                                      │
│          │  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐    │
│          │  │ Best    │ │ Worst   │ │ Streak  │ │ Sharpe  │    │
│          │  │ Day     │ │ Day     │ │ 4 green │ │ 1.82    │    │
│          │  │ +$1,240 │ │ -$870   │ │ days    │ │         │    │
│          │  └─────────┘ └─────────┘ └─────────┘ └─────────┘    │
│          │                                                      │
│          │  ┌───────────────────────────────────────────────┐    │
│          │  │          EQUITY CURVE                         │    │
│          │  │   📈 Combined / Scalping / Swing / Intraday  │    │
│          │  │                                               │    │
│          │  │   [line chart, ~200px height]                 │    │
│          │  │                                               │    │
│          │  └───────────────────────────────────────────────┘    │
│          │                                                      │
│          │  ┌───────────────────────────────────────────────┐    │
│          │  │          DAILY P&L (bar chart)                │    │
│          │  │   green bars up, red bars down                │    │
│          │  │   [bar chart, ~150px height]                  │    │
│          │  └───────────────────────────────────────────────┘    │
│          │                                                      │
│          │  ┌───────────────────────────────────────────────┐    │
│          │  │          RECENT TRADES                        │    │
│          │  │  Time    Symbol  Action  Qty  Price    P&L    │    │
│          │  │  09:31   NVDA    BUY     85   175.87   —      │    │
│          │  │  09:45   NVDA    SELL    85   176.92  +$89    │    │
│          │  │  ...                                          │    │
│          │  │  [View all trades →]                          │    │
│          │  └───────────────────────────────────────────────┘    │
│          │                                                      │
└──────────┴──────────────────────────────────────────────────────┘
```

**Mobile layout:** Cards stack vertically. Sidebar becomes bottom tab bar (4 icons: Overview, Trades, Strategy, Calendar). Equity curve and P&L chart go full-width. Metrics cards become 2-column grid.

### 6.2 Trade History (`/trades`)

```
┌───────────────────────────────────────────────────────────────┐
│  Trade History                                 [Export CSV ↓] │
│                                                               │
│  [Bot: All ▾] [Strategy: All ▾] [Symbol: ___] [Date range ▾] │
│                                                               │
│  ┌───────────────────────────────────────────────────────────┐│
│  │ Date       Time   Bot      Strategy      Symbol  Action  ││
│  │ Qty    Price     P&L       Reason                        ││
│  ├───────────────────────────────────────────────────────────┤│
│  │ 03/20  09:31  Intraday  VWAPBounce   NVDA    BUY        ││
│  │ 85     $175.87   —       0.8% below VWAP=177.21         ││
│  ├───────────────────────────────────────────────────────────┤│
│  │ 03/20  09:45  Intraday  VWAPBounce   NVDA    SELL       ││
│  │ 85     $176.92   +$89.25 Target hit +0.6%               ││
│  ├───────────────────────────────────────────────────────────┤│
│  │ ...                                                      ││
│  └───────────────────────────────────────────────────────────┘│
│                                                               │
│  Showing 1-50 of 150 trades     [← Prev] [Next →]            │
└───────────────────────────────────────────────────────────────┘
```

**Mobile:** Table switches to card-based layout. Each trade is a card with symbol + action prominent, details below.

### 6.3 Strategy Performance (`/strategies`)

```
┌───────────────────────────────────────────────────────────────┐
│  Strategy Performance                     [Date range: All ▾] │
│                                                               │
│  ┌───────────────────────────────────────────────────────────┐│
│  │ Strategy       Bot      Trades  Win%   Avg Win  Avg Loss ││
│  │                                        Profit Factor  P&L││
│  ├───────────────────────────────────────────────────────────┤│
│  │ VWAPBounce     Intraday   42    64.3%   $78     $52     ││
│  │                                        1.85    +$1,240  ││
│  ├───────────────────────────────────────────────────────────┤│
│  │ MomentumScalp  Scalping   38    57.9%   $45     $38     ││
│  │                                        1.38    +$520    ││
│  │ ...                                                      ││
│  └───────────────────────────────────────────────────────────┘│
│                                                               │
│  ┌───────────────────────────────────────────────────────────┐│
│  │  STRATEGY COMPARISON (horizontal bar chart)               ││
│  │                                                           ││
│  │  VWAPBounce    ████████████████████  +$1,240              ││
│  │  MomentumScalp ██████████           +$520                ││
│  │  ORB           ████████             +$410                ││
│  │  MeanReversion ██████               +$280                ││
│  │  IntradayMR    ████                 +$180                ││
│  │  LeveragedSwing ██████████████      +$890                ││
│  └───────────────────────────────────────────────────────────┘│
│                                                               │
│  ┌───────────────────────────────────────────────────────────┐│
│  │  WIN RATE COMPARISON (horizontal bar chart)               ││
│  │  [similar layout, showing win rate %]                     ││
│  └───────────────────────────────────────────────────────────┘│
└───────────────────────────────────────────────────────────────┘
```

### 6.4 P&L Calendar (`/calendar`)

```
┌───────────────────────────────────────────────────────────────┐
│  P&L Calendar                        [Bot: All ▾] [2026 ▾]   │
│                                                               │
│  March 2026                                                   │
│  ┌─────┬─────┬─────┬─────┬─────┬─────┬─────┐                │
│  │ Mon │ Tue │ Wed │ Thu │ Fri │ Sat │ Sun │                │
│  ├─────┼─────┼─────┼─────┼─────┼─────┼─────┤                │
│  │     │     │     │     │     │  1  │  2  │                │
│  ├─────┼─────┼─────┼─────┼─────┼─────┼─────┤                │
│  │ ██3 │ ██4 │ ██5 │ ██6 │ ██7 │  8  │  9  │                │
│  │+$320│-$110│+$450│+$89 │+$210│     │     │                │
│  ├─────┼─────┼─────┼─────┼─────┼─────┼─────┤                │
│  │ ...                                      │                │
│  └─────┴─────┴─────┴─────┴─────┴─────┴─────┘                │
│                                                               │
│  Legend: ████ = strong green ($300+)  ██ = light green        │
│          ████ = strong red (-$300+)   ██ = light red          │
│          ░░ = no trades / weekend                             │
│                                                               │
│  Monthly Summary: +$2,340  |  15 green days  |  7 red days   │
└───────────────────────────────────────────────────────────────┘
```

**Calendar cell colors** — 5-tier gradient:
- `> +$300`: strong green `#16a34a`
- `+$1 to +$300`: light green `#4ade80` at 40% opacity
- `$0`: neutral gray
- `-$1 to -$300`: light red `#f87171` at 40% opacity
- `< -$300`: strong red `#dc2626`

**Click a day** → tooltip or expandable showing trades for that day.

---

## 7. Chart Specifications

| Chart | Library | Component | Data Source | Details |
|-------|---------|-----------|-------------|---------|
| Equity Curve | Recharts `<LineChart>` | `EquityCurve.tsx` | `snapshots.getEquityCurve` | Multi-line (one per bot + combined). Toggle lines on/off. Tooltip shows date + equity value. X-axis: dates. Y-axis: dollar amount with `$` formatting. Responsive, 300px desktop / 200px mobile height. |
| Daily P&L Bars | Recharts `<BarChart>` | `DailyPnlChart.tsx` | `snapshots.getDailyPnl` | Green bars (positive P&L), red bars (negative). Tooltip: date + P&L amount + trade count. |
| Strategy P&L Bars | Recharts `<BarChart>` horizontal | `StrategyBarChart.tsx` | `stats.getStrategyStats` | Horizontal bars, one per strategy, colored by bot. Sort by total P&L descending. |
| Strategy Win Rate | Recharts `<BarChart>` horizontal | `StrategyWinRate.tsx` | `stats.getStrategyStats` | Horizontal bars showing win %. Reference line at 50%. |
| P&L Calendar | Custom component (CSS Grid) | `PnlCalendar.tsx` | `snapshots.getDailyPnl` | No charting library — pure CSS grid with colored cells. Click for day details. |

**Recharts config:**
- Font: `Inter` (via next/font/google)
- Axis tick color: `#8888a0`
- Grid line color: `#1e1e2e` (very subtle)
- Tooltip background: `#1a1a28` with `border: 1px solid #2a2a3a`
- Animation duration: 300ms
- `<ResponsiveContainer>` wrapping all charts

---

## 8. MVP Scope

### ✅ MVP (v1) — What gets built

1. **Dashboard overview page** (`/`)
   - 8 metric cards (total equity, total P&L, best day, worst day, max drawdown, streak, win rate, total trades)
   - Equity curve chart (combined + per-bot toggle)
   - Daily P&L bar chart
   - Recent trades mini-table (last 10)

2. **Trade history page** (`/trades`)
   - Full trade table with all fields
   - Filters: bot, strategy, symbol, date range
   - Pagination (50 per page)
   - CSV export button

3. **Strategy performance page** (`/strategies`)
   - Stats table for all 6 strategies
   - P&L comparison bar chart
   - Win rate comparison bar chart

4. **P&L calendar page** (`/calendar`)
   - Monthly calendar heatmap
   - Month navigation (prev/next)
   - Day click → trade details tooltip
   - Monthly summary stats

5. **Data pipeline**
   - Sync script (reads local JSON → pushes to Convex)
   - Backfill script for existing ~150 trades
   - Seed script for initial equity snapshots
   - launchd plist for automated sync every 5 min
   - Convex cron for daily snapshot recalculation

6. **Infrastructure**
   - Dark theme (default and only theme — no toggle needed)
   - Mobile responsive (bottom tab nav, stacked layouts)
   - Bot selector in header (global filter)
   - Date range selector in header
   - Sidebar navigation (desktop)
   - Sync status indicator (last synced time in footer/settings)

### ❌ Deferred to Phase 2

- Notes & learnings log
- Risk metrics (drawdown chart, exposure over time)
- Alerts history (blocked trades, hard stops)
- Strategy comparison (overlaid equity curves)
- Settings page (bot config, sync schedule)
- Authentication (not needed — single user, no sensitive data beyond paper trading)

---

## 9. Implementation Phases

### Phase 1: Project Setup (1 hour)
- `npx create-next-app@latest trading-dashboard --typescript --tailwind --app --src-dir=false`
- `npx convex init` (new Convex project — NOT the kanban one)
- Install deps: `npm i convex recharts date-fns`
- Set up shadcn/ui: `npx shadcn@latest init` → add card, table, button, select, input, badge, skeleton, dropdown-menu, popover, calendar
- Configure dark theme in `globals.css` and `tailwind.config.ts`
- Set up `next/font/google` with Inter
- Create GitHub repo, push initial commit
- Connect to Vercel

### Phase 2: Convex Schema + Functions (2 hours)
- Define `convex/schema.ts`
- Implement all query functions (trades.list, snapshots.getEquityCurve, stats.getStrategyStats, stats.getKeyMetrics, snapshots.getDailyPnl)
- Implement mutation functions (trades.upsertBatch, snapshots.upsert, syncState.update)
- Implement cron job (snapshots.recalculateToday)
- Deploy Convex schema: `npx convex deploy`
- Test functions in Convex dashboard

### Phase 3: Data Pipeline + Backfill (2 hours)
- Write `scripts/sync-config.json` (bot directory mapping)
- Write `scripts/sync-to-convex.ts` (main sync logic)
- Write `scripts/backfill.ts` (import all existing trades)
- Write `scripts/seed-snapshots.ts` (generate equity snapshots from trade history)
- Run backfill to import ~150 existing trades
- Run seed to create daily snapshots
- Test sync script end-to-end
- Create launchd plist, install and test

### Phase 4: Layout + Navigation (1.5 hours)
- Build `app/layout.tsx` with dark theme wrapper + Convex provider
- Build `components/layout/Sidebar.tsx` (desktop)
- Build `components/layout/MobileNav.tsx` (bottom tabs)
- Build `components/layout/Header.tsx` with BotSelector + DateRange
- Build `lib/hooks/useBotFilter.ts` and `useDateRange.ts`
- Build `lib/constants.ts` (colors, bot names, strategy names)
- Build `lib/utils.ts` (formatCurrency, formatDate, cn)
- Test responsive layout at common breakpoints

### Phase 5: Dashboard Overview (2 hours)
- Build `components/dashboard/MetricsCards.tsx` — 8 cards in 2-row grid
- Build `components/dashboard/EquityCurve.tsx` — Recharts line chart with bot toggle
- Build `components/dashboard/DailyPnlChart.tsx` — Recharts bar chart
- Build `components/dashboard/RecentTrades.tsx` — last 10 trades mini-table
- Wire up `app/page.tsx` with Convex queries
- Add loading skeletons for all components
- Test with real data from backfill

### Phase 6: Trade History Page (1.5 hours)
- Build `components/trades/TradeFilters.tsx` — filter controls
- Build `components/trades/TradeTable.tsx` — full table with sorting
- Build `components/trades/TradeRow.tsx` — styled row (green BUY/red SELL badges)
- Build CSV export logic (client-side, generates and downloads CSV)
- Wire up `app/trades/page.tsx`
- Implement pagination with cursor-based navigation
- Test filters and pagination

### Phase 7: Strategy Performance Page (1.5 hours)
- Build `components/strategies/StrategyTable.tsx` — stats table
- Build `components/strategies/StrategyBarChart.tsx` — P&L comparison
- Build `components/strategies/StrategyWinRate.tsx` — win rate bars
- Wire up `app/strategies/page.tsx`
- Test with real strategy data

### Phase 8: P&L Calendar Page (1.5 hours)
- Build `components/calendar/PnlCalendar.tsx` — CSS grid calendar
- Implement color gradient logic (5-tier green/red)
- Implement month navigation
- Implement day click → tooltip with trades
- Monthly summary row
- Wire up `app/calendar/page.tsx`

### Phase 9: Polish + Deploy (1.5 hours)
- Responsive testing on iPhone viewport (375px, 390px, 428px)
- Empty state handling (no trades, no data for date range, bot not synced)
- Error boundaries for failed Convex queries
- Loading states (skeleton screens, not spinners)
- Performance: ensure Convex queries are efficient, no unnecessary re-renders
- Sync status indicator (footer badge showing "Last synced: 2 min ago")
- Final Vercel deploy
- Test on actual phone (Quaid's iPhone)

### Total estimated time: ~14 hours of coding agent work

---

## 10. Data Backfill Plan

### Step 1: Discover existing trade logs

The backfill script will:
1. Read `sync-config.json` for bot log directories
2. Glob `logs/trades_*.json` in each directory
3. Sort files chronologically

### Step 2: Import trades

For each file, for each trade:
1. Parse JSON array
2. Map to Convex trade schema:
   - `bot`: from config
   - `tradeKey`: `${bot}_${timestamp}_${symbol}_${action}`
   - `date`: derive from timestamp (convert PT → ET, determine market date)
   - `timestamp`: convert from PT to UTC ISO string
   - All other fields: direct mapping
3. Batch upsert to Convex (50 per mutation)

### Step 3: Generate equity snapshots

Since no historical daily equity snapshots exist, reconstruct from trades:
1. Set starting equity per bot (query Quaid for initial capital — likely $100,000 per bot for paper trading)
2. For each trading day (in order):
   a. Sum all realized P&L (sells with `pnl` field) for that bot on that day
   b. New equity = previous equity + day's P&L
   c. Count trades, wins, losses
   d. Insert into `dailySnapshots`
3. Generate `dailyAggregate` entries by summing across bots

**Edge case:** If a sell trade doesn't have a `pnl` field, we can estimate P&L by finding the matching buy (same symbol, same bot, most recent buy before this sell) and calculating: `(sell_price - buy_price) * qty`. This is imperfect (partial fills, multiple positions) but better than nothing. Flag these as estimated.

### Step 4: Verify

- Count trades in Convex vs total trades in JSON files — should match
- Check equity curve makes sense (no wild jumps)
- Print summary: trades imported, days covered, total P&L, final equity per bot

---

## 11. Daily Sync Design

### Automatic (launchd — every 5 minutes)

The sync script runs every 5 min via launchd:
1. Reads `syncState` from Convex for each bot
2. Checks for new trades since last sync
3. Pushes new trades
4. Updates `syncState`

**Why 5 minutes?** Bots trade during market hours (6:30 AM - 1 PM PT). 5 minutes gives near-real-time visibility without hammering the file system or Convex. Could go to 1 minute if needed, but 5 is fine.

### Daily snapshot (Convex cron — 1:30 PM PT)

At market close + 30 min buffer:
1. Convex cron fires `recalculateToday`
2. Aggregates all trades for the day per bot
3. Computes equity, P&L, win/loss counts
4. Upserts `dailySnapshots` and `dailyAggregate`

### Manual sync

The sync script can also be run manually: `npx tsx scripts/sync-to-convex.ts`
Useful for debugging or forcing a sync after fixing data issues.

### What if the MacBook is off?

- The sync plist won't fire. Trades accumulate in JSON files.
- Next time the Mac boots, launchd will fire the sync immediately (it catches up on missed intervals).
- The sync script processes ALL unsynced trades, not just the latest file. So it self-heals.
- The Convex cron still fires (server-side), but will just see 0 trades for that day. When trades eventually sync, the next day's cron run will NOT retroactively fix past days. **Solution:** The sync script also calls `recalculateToday` for each day it processes trades for. This ensures snapshots are correct even after delayed syncs.

---

## 12. Deployment Plan

### GitHub
1. Create repo: `scarlettaibot1/trading-dashboard`
2. Push code
3. Branch strategy: `main` only (no need for complex branching on a personal project)

### Convex
1. Create NEW Convex project (do NOT use the kanban project's Convex deployment)
2. `npx convex deploy` from the project root
3. Store Convex deployment URL in `.env.local` and Vercel env vars:
   - `NEXT_PUBLIC_CONVEX_URL=https://xxx.convex.cloud`
4. Also set `CONVEX_DEPLOY_KEY` in the sync script's environment (for the local cron to authenticate)

### Vercel
1. Import repo from GitHub into Vercel (scarlettaibot1-9290 account)
2. Framework: Next.js (auto-detected)
3. Environment variables: `NEXT_PUBLIC_CONVEX_URL`
4. Deploy
5. Default URL: `trading-dashboard-xxx.vercel.app`
6. Optional custom domain later (e.g., `trades.quaid.dev` or similar)

### Local (sync script)
1. Clone repo on MacBook: `~/repos/trading-dashboard/`
2. `npm install`
3. Create `.env.local` with Convex URL
4. Run backfill: `npx tsx scripts/backfill.ts`
5. Run seed: `npx tsx scripts/seed-snapshots.ts`
6. Install launchd plist: `cp scripts/com.trading-dashboard.sync.plist ~/Library/LaunchAgents/ && launchctl load ~/Library/LaunchAgents/com.trading-dashboard.sync.plist`
7. Verify sync is running: check logs at `~/.openclaw/workspace/logs/trading-sync.log`

---

## 13. Edge Cases & Error Handling

| Scenario | Handling |
|----------|----------|
| **Malformed JSON log file** | `try/catch` around `JSON.parse`. Log error to `sync-errors.log`, skip file, continue. Don't crash the sync. |
| **Missing `strategy` field** | Infer from bot type. If scalping bot → check `reason` text for clues. Fallback: `"Unknown"`. |
| **Missing `timestamp`** | Skip the trade entirely. Log warning. |
| **Missing `pnl` on SELL** | Try to match with most recent BUY of same symbol from same bot. Calculate estimated P&L. Flag as `estimated: true`. |
| **Duplicate trades** | `tradeKey` dedup prevents doubles. `upsertBatch` checks for existing `tradeKey` before insert. |
| **Convex unreachable** | Retry 3x with exponential backoff (1s, 5s, 15s). If still down, exit with code 1. launchd retries next cycle. |
| **Bot not running (no new trades)** | Normal case. Sync script sees no new trades, updates `lastSyncAt`, exits cleanly. |
| **Timezone handling** | Bots log in PT (America/Los_Angeles). Sync script converts to UTC for storage. For `date` field (market date), convert to ET (America/New_York) — trades before 4 PM ET are that day, after 4 PM ET are next trading day. Display in PT in the UI (Quaid is in PT). |
| **Weekend/holiday trades** | Shouldn't happen (market closed), but if they exist, store them normally. Calendar will show them on the correct day. |
| **Very large trade history** | Pagination in UI (50/page). Convex indexes ensure queries are fast. If >10K trades in future, consider date-range partitioning in queries. |
| **Empty state (no data yet)** | Show friendly empty states: "No trades yet. Run the sync script to import data." with a subtle illustration or icon. |
| **Partial day data** | Metrics cards and charts update in real-time as new trades sync. "Today" row in calendar shows running total. |

---

## 14. Component Props & Types

```typescript
// lib/types.ts

export type Bot = "scalping" | "swing" | "intraday";
export type Strategy = "MomentumScalp" | "IntradayMR" | "MeanReversion" | "LeveragedSwing" | "ORB" | "VWAPBounce";
export type Action = "BUY" | "SELL";

export interface Trade {
  _id: string;
  action: Action;
  symbol: string;
  qty: number;
  price: number;
  reason: string;
  strategy: Strategy;
  fillStatus: string;
  timestamp: string;  // UTC ISO
  bot: Bot;
  date: string;       // YYYY-MM-DD in ET
  pnl?: number;
  tradeKey: string;
}

export interface DailySnapshot {
  _id: string;
  bot: Bot;
  date: string;
  equity: number;
  dayPnl: number;
  tradeCount: number;
  winCount: number;
  lossCount: number;
}

export interface StrategyStats {
  strategy: Strategy;
  bot: Bot;
  totalTrades: number;
  winCount: number;
  lossCount: number;
  winRate: number;       // 0-100
  avgWin: number;        // average winning trade $
  avgLoss: number;       // average losing trade $ (positive number)
  profitFactor: number;  // gross profit / gross loss
  totalPnl: number;
}

export interface KeyMetrics {
  totalEquity: number;
  totalPnl: number;
  bestDay: { date: string; pnl: number };
  worstDay: { date: string; pnl: number };
  maxDrawdown: number;      // percentage, negative
  maxDrawdownDollar: number; // dollar amount, negative
  currentStreak: { type: "win" | "loss"; days: number };
  sharpeRatio: number | null;
  totalTrades: number;
  overallWinRate: number;   // 0-100
}

export interface DateRange {
  start: string;  // YYYY-MM-DD
  end: string;    // YYYY-MM-DD
}

export type DateRangePreset = "7d" | "30d" | "90d" | "ytd" | "all";
```

---

## 15. Dependencies

```json
{
  "dependencies": {
    "next": "^15.0.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "convex": "^1.17.0",
    "recharts": "^2.15.0",
    "date-fns": "^4.1.0",
    "date-fns-tz": "^3.2.0",
    "clsx": "^2.1.0",
    "tailwind-merge": "^2.6.0",
    "class-variance-authority": "^0.7.0",
    "lucide-react": "^0.460.0",
    "@radix-ui/react-select": "^2.1.0",
    "@radix-ui/react-popover": "^1.1.0",
    "@radix-ui/react-dropdown-menu": "^2.1.0"
  },
  "devDependencies": {
    "typescript": "^5.7.0",
    "tailwindcss": "^4.0.0",
    "@types/node": "^22.0.0",
    "@types/react": "^19.0.0",
    "tsx": "^4.19.0"
  }
}
```

---

## 16. Pre-Build Checklist (Questions to Confirm)

Before the coding agent starts, these need answers:

1. **Bot log directories** — What are the exact paths to each bot's `logs/` folder?
   - Scalping: `/Users/kade/trading/scalping-bot/logs/` ?
   - Swing: `/Users/kade/trading/swing-bot/logs/` ?
   - Intraday: `/Users/kade/trading/intraday-bot/logs/` ?

2. **Starting equity per bot** — What was each bot's initial capital? (Needed for equity curve backfill)
   - All $100,000? Different amounts?

3. **Log file structure** — Is it one `trades_YYYYMMDD.json` per bot, or do all bots write to the same directory? Are the files arrays of trades or newline-delimited JSON?

4. **Bot identification in logs** — Do the trade JSON objects contain a `bot` field, or do we determine bot identity purely from which directory the file is in?

5. **Peak equity files** — What's the exact format of `peak_equity.json`? Can we use `week_start_equity` as a reference point for equity reconstruction?

6. **Convex project** — Should we create a brand new Convex project, or reuse the kanban board's Convex deployment (add tables to existing project)?
   - **Recommendation:** New project. Keeps concerns separated. Different deployment lifecycle.

---

## Summary

This is a 14-hour build spread across 9 phases. The MVP delivers a fully functional dark-themed trading dashboard with:
- Real-time equity curves, daily P&L, strategy stats, and a calendar heatmap
- Searchable/filterable trade history with CSV export
- Automated data pipeline (local cron + Convex cron)
- Mobile-responsive design
- Professional dark theme

Phase 2 adds notes, risk metrics, alerts, and strategy comparison — but the MVP alone gives Quaid everything he needs to monitor his bots from his phone in Cabo.

---

## 17. Dashboard Clarity Phase (Post-MVP)

**Status: PHASES 1-3 COMPLETE** (2026-04-14)

This multi-phase improvement plan focuses on making the dashboard self-improving and production-clear before adding new features.

### Phase 1: Dashboard Clarity ✅ DONE

**Goal:** Make the existing dashboard clear about what it's showing and how strategies relate to bots.

**Completed:**

1. **Overview bot-type filtering** — Added `BotFilter` component to the overview page. User can switch between:
   - All (combined) — default
   - Scalping only
   - Swing only
   - Intraday only
   - All dashboard widgets (MetricsCards, EquityCurve, DailyPnlChart, RecentTrades) respect the filter.

2. **Strategies tab categorization** — Strategies are now grouped into:
   - **Active Strategies** — Real trading strategies currently running (MomentumScalp, IntradayMR, MeanReversion, LevSwing, ORB, VWAPBounce)
   - **Dormant Strategies** — Paused strategies (none currently, but the infrastructure is ready)
   - **System Actions** — Maintenance/risk management (MaxLossBackstop, Reconciliation)
   - Each strategy clearly shows which bot it belongs to.
   - Charts only show active strategies; system actions are visually de-emphasized.

3. **Convex query updates:**
   - `snapshots.getDailyPnl` now accepts `bot` param for per-bot daily P&L.
   - `trades.getRecent` now accepts `bot` param for bot-filtered recent trades.

**Files changed:**
- `app/page.tsx` — client component with bot filter state
- `app/strategies/page.tsx` — grouped strategy tables + filtered charts
- `components/dashboard/bot-filter.tsx` — NEW: bot filter pill buttons
- `components/dashboard/equity-curve.tsx` — accepts `bot` prop, single-bot vs combined view
- `components/dashboard/daily-pnl-chart.tsx` — accepts `bot` prop
- `components/dashboard/recent-trades.tsx` — accepts `bot` prop
- `convex/snapshots.ts` — `getDailyPnl` supports `bot` filter
- `convex/trades.ts` — `getRecent` supports `bot` filter
- `lib/constants.ts` — added `STRATEGY_META`, `CATEGORY_LABELS`, `CATEGORY_DESCRIPTIONS`

### Phase 2: Bot Memory Foundation ✅ DONE

**Status: COMPLETE** (2026-04-14)

**Goal:** Build the per-bot markdown memory structure and daily journal generation foundation.

**Completed:**

1. **Per-bot memory directory structure** — Created `memory/` in each of the 3 active bot projects:
   - `algo-trading-scalping/memory/`
   - `algo-trading-swing/memory/`
   - `algo-trading-intraday/memory/`

   Each contains:
   - `README.md` — Documents the memory structure, data sources, and active strategies
   - `strategy-notes.md` — Persistent strategy observations (populated over time)
   - `journal/YYYY-MM-DD.md` — Auto-generated daily trading journals
   - `incidents/YYYY-MM-DD.md` — Auto-extracted incident reports

2. **Daily journal generation script** — `tools/generate-bot-journal.py`
   - Reads `logs/trades_YYYYMMDD.json` for trade data
   - Reads `logs/bot_YYYYMMDD.log` for operational context
   - Reads `config.json` for risk parameter snapshot
   - Produces per-bot daily journal with:
     - Trade table (time, action, symbol, qty, price, strategy, reason)
     - Strategy breakdown summary
     - Open positions (extracted from log equity lines)
     - Config snapshot (risk params at time of trading)
     - Estimated P&L (FIFO buy/sell matching)
   - Shell wrapper: `tools/generate-bot-journal.sh`
   - Supports: single date, `--backfill`, `--backfill --since YYYY-MM-DD`, `--dry-run`

3. **Incident extraction** — Built into the journal generator
   - Extracts real operational incidents from bot logs (not routine noise)
   - Categories: ERROR, orphaned_position, phantom_state, margin_warning, order_timeout, crash, traceback, max_loss_backstop, etc.
   - Noise filtering: ignores config dumps, DRY RUN lines, routine position caps, startup throttles
   - Produces separate `incidents/YYYY-MM-DD.md` grouped by category with timestamps

4. **Initial backfill** — Ran across all 3 bots, all available dates:
   - 50 daily journals generated
   - 33 incident reports extracted
   - Covers 2026-02-26 through 2026-04-14

**Files created/changed:**
- `projects/algo-trading-scalping/memory/` — README, strategy-notes, journal/*, incidents/*
- `projects/algo-trading-swing/memory/` — README, strategy-notes, journal/*, incidents/*
- `projects/algo-trading-intraday/memory/` — README, strategy-notes, journal/*, incidents/*
- `tools/generate-bot-journal.py` — Main journal generation script
- `tools/generate-bot-journal.sh` — Shell wrapper

**Markdown is source of truth:** All bot memory is in markdown files within each bot's project directory. No Convex/dashboard ingestion yet — that comes in Phase 3.

### Phase 3: Dashboard Memory Ingestion ✅ DONE + ACTIVATED

**Status: FULLY DEPLOYED & VERIFIED** (2026-04-14)

**Goal:** Build the Convex ingestion layer to bring bot journal/incident markdown into the dashboard database, enabling visibility and future insights.

**Completed (code):**

1. **New Convex tables** — Added `botJournals` and `botIncidents` to schema:
   - `botJournals`: bot, date, dayOfWeek, trade/buy/sell counts, estimated P&L, equity, symbols, strategies, incident count, full raw markdown, syncedAt. Indexed by bot+date, bot, date.
   - `botIncidents`: bot, date, category, timestamp, detail, symbol (extracted), syncedAt. Indexed by bot+date, bot, date, category, bot+category.

2. **Convex queries** — `convex/botJournals.ts` and `convex/botIncidents.ts`:
   - `botJournals.list` — List journals with bot/date-range filters, paginated
   - `botJournals.getByBotDate` — Get a specific journal by bot+date
   - `botJournals.upsert` — Single journal upsert (dedup by bot+date)
   - `botJournals.upsertBatch` — Batch upsert for backfill
   - `botIncidents.list` — List incidents with bot/category/date-range filters
   - `botIncidents.getSummary` — Incident counts by category, bot, and date
   - `botIncidents.upsertBatch` — Batch upsert with dedup by bot+date+timestamp+category+detail
   - `botIncidents.insertBatch` — Fast insert without dedup (for use after clearForDate in backfill)
   - `botIncidents.clearForDate` — Clear incidents for re-ingestion

3. **Journal/incident sync script** — `scripts/sync-journals-to-convex.ts`:
   - Parses journal markdown: extracts day-of-week, trade counts, estimated P&L, equity, symbols, strategies, incident count, stores full raw markdown
   - Parses incident markdown: extracts category (normalized to snake_case), timestamp, detail, auto-detects symbol from log line
   - Supports: `--backfill` (all dates), `--date YYYY-MM-DD`, `--since YYYY-MM-DD`, default (today)
   - Backfill mode uses clear+insert pattern to avoid Convex read limits (32K doc limit hit with dedup on large datasets)
   - Daily mode uses dedup upsert for incremental safety
   - Batches incidents in groups of 20 for Convex mutation limits
   - Connects via `ConvexHttpClient` using `NEXT_PUBLIC_CONVEX_URL`

4. **launchd schedule** — `scripts/com.trading-dashboard.sync-journals.plist`:
   - Runs daily at 1:50 PM PT (after journal generation at 1:45 PM PT, after market close)
   - Logs to `~/.openclaw/workspace/logs/journal-sync.log`
   - Includes `NEXT_PUBLIC_CONVEX_URL` env var for Convex connectivity

**Activated & Verified (2026-04-14):**

5. **Convex deployment** — Schema + functions deployed to both environments:
   - **Dev:** `dashing-anteater-724.convex.cloud` — all indexes created, functions live
   - **Prod:** `avid-marten-817.convex.cloud` — all indexes created, functions live

6. **Backfill completed** — All historical journal/incident data ingested:
   - **50 journals** across 3 bots (scalping: 15, swing: 20, intraday: 15)
   - **15,373 incidents** across 3 bots (scalping: 4,358, swing: 5,557, intraday: 5,458)
   - Incident categories: error (15,095), orphaned_position (110), order_timeout (77), phantom_state (72), margin_warning (19)
   - Date range: 2026-02-26 through 2026-04-14
   - Backfill run on both dev and prod

7. **Queries verified live:**
   - `botJournals.list` — returns journals with full parsed data (trade counts, P&L, symbols, strategies)
   - `botJournals.getByBotDate` — specific journal lookup works (tested: scalping 2026-04-14)
   - `botIncidents.getSummary` — aggregated counts by category/bot/date
   - `botIncidents.list` — filtered incident listing

8. **launchd job installed and loaded:**
   - Plist copied to `~/Library/LaunchAgents/com.trading-dashboard.sync-journals.plist`
   - Loaded via `launchctl load` — confirmed running (exit status 0)
   - Will fire daily at 1:50 PM PT automatically

**Files created/changed:**
- `convex/schema.ts` — Added `botJournals` and `botIncidents` table definitions
- `convex/botJournals.ts` — NEW: queries + mutations for journal data
- `convex/botIncidents.ts` — NEW: queries + mutations for incident data (including `insertBatch` for backfill)
- `convex/crons.ts` — Added note about local journal sync schedule
- `scripts/sync-journals-to-convex.ts` — NEW: markdown parser + Convex ingestion (with backfill mode fix)
- `scripts/com.trading-dashboard.sync-journals.plist` — NEW: launchd schedule (with env vars)

**Data flow (Phase 3) — LIVE:**
```
Bot logs → generate-bot-journal.py → memory/journal/*.md + memory/incidents/*.md
                                          ↓ (launchd 1:50 PM PT daily)
                                   sync-journals-to-convex.ts
                                          ↓
                                   Convex: botJournals + botIncidents tables
                                          ↓ (real-time subscriptions)
                                   Dashboard queries (ready for Phase 4 UI)
```

### Phase 4: Dashboard Memory UI + Insights ✅ DONE

**Status: COMPLETE** (2026-04-14)

**Goal:** Add dashboard pages/components to visualize journal and incident data. Surface health insights on overview.

**Completed:**

1. **Bot Journal page** (`/journal`) — Timeline of daily bot journals:
   - Grouped by date with expandable entries per bot
   - Shows trade counts, buy/sell breakdown, estimated P&L, incident badges
   - Symbol tags for quick scanning
   - Expandable raw markdown view of full journal
   - BotFilter support (All / Scalping / Swing / Intraday)
   - Mobile-responsive card layout

2. **Incidents page** (`/incidents`) — Full incident log with filtering and trends:
   - Summary cards: total incidents + top 3 categories with counts
   - Incident trend chart (Recharts bar chart, incidents per day over time)
   - Bot and category filter dropdowns
   - Paginated incident table (desktop: full table, mobile: card layout)
   - Color-coded category badges
   - 50 per page with pagination controls

3. **Incident Trend Chart component** — `components/dashboard/incident-trend-chart.tsx`:
   - Recharts bar chart showing daily incident volume
   - Matches existing chart styling (dark theme, consistent tooltips, axes)
   - Driven by `getSummary.byDate` data (no new Convex query needed)

4. **Bot Health Cards on Overview** — `components/dashboard/bot-health-cards.tsx`:
   - Added to overview page between charts and recent trades
   - 3-column layout: Recent Activity (7-day journal stats, avg trades/day, P&L trend), Incident Summary (total + top categories), Active Bots (which bots are running, latest journal date)
   - Respects bot filter
   - Links to Journal and Incidents pages

5. **Navigation updated** — Added Journal (BookOpen icon) and Incidents (ShieldAlert icon) to sidebar + mobile bottom tabs

**Files created:**
- `app/journal/page.tsx` — Bot journal timeline page
- `app/incidents/page.tsx` — Incident log with filtering
- `components/dashboard/incident-trend-chart.tsx` — Incident trend bar chart
- `components/dashboard/bot-health-cards.tsx` — Bot health insight cards

**Files changed:**
- `components/layout/navigation.tsx` — Added Journal + Incidents nav links
- `app/page.tsx` — Added BotHealthCards to overview page

**What was NOT built (deferred to Phase 5+):**
- Automated insights generation (e.g., "VWAPBounce underperforming this week") — needs more data + AI analysis layer
- Weekly summary generator that distills daily journals into strategy-notes.md — needs a cron/agent job, not a dashboard feature
- Strategy performance tracking over windowed time ranges (7d, 30d, 90d) — can be added to Strategies page later
- Approval workflow — explicitly Phase 5

### Phase 5: Approval Workflow + Self-Improving Loop (NEXT)

**Goal:** Close the loop — bot reads its own memory, proposes parameter adjustments, Quaid approves.

- Bot reads strategy-notes.md and recent journals before trading decisions
- Proposes config changes based on observed patterns
- Dashboard approval UI: Quaid reviews and approves/rejects parameter changes
- Automated weekly performance reviews with trend analysis
- Automated insights generation (moved from Phase 4 — requires AI analysis layer)
- Weekly summary generator (moved from Phase 4 — cron job, not UI)
- Windowed strategy performance tracking (7d/30d/90d)
