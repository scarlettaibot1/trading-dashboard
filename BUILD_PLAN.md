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

### Phase 5: Approval Workflow + Self-Improving Loop ✅ DONE

**Status: COMPLETE** (2026-04-14)

**Goal:** Close the loop — bot proposes parameter adjustments, Quaid approves/rejects via the dashboard. Full audit trail. Bots never self-edit.

**Completed:**

1. **`botSuggestions` Convex table** — New table with full schema:
   - Fields: bot, strategy, type (param_change / strategy_toggle / risk_adjustment / observation), title, description, evidence, currentValue, proposedValue, configPath, priority (low/medium/high/critical), status (pending/approved/rejected/expired), reviewedAt, reviewNote, createdAt, expiresAt
   - Indexes: by_status, by_bot, by_bot_status, by_createdAt

2. **Convex queries & mutations** — `convex/botSuggestions.ts`:
   - `list` — Filter by bot, status, type; sorted pending-first then by createdAt desc
   - `pendingCount` — For nav badge (real-time count of pending suggestions)
   - `get` — Single suggestion lookup by ID
   - `submit` — Bot submits a new proposal (always starts as "pending")
   - `approve` — Quaid approves; records timestamp + optional review note
   - `reject` — Quaid rejects; records timestamp + optional review note
   - `expireStale` (internalMutation) — Cron-driven: auto-expires pending suggestions past their expiresAt date

3. **Suggestions dashboard page** (`/suggestions`):
   - Status filter tabs (All / Pending / Approved / Rejected / Expired)
   - BotFilter support (All / Scalping / Swing / Intraday)
   - Expandable suggestion cards showing:
     - Bot badge, type badge, priority indicator
     - Title + strategy reference
     - Expanded: full description, proposed change (current → proposed with config path), evidence block, metadata (timestamps), review note
   - **Approve/Reject workflow** — two-step confirmation with optional note textarea
   - Empty state with helpful guidance text
   - Pending count badge in header

4. **Navigation updated** — Added "Suggestions" (Lightbulb icon) to sidebar + mobile bottom tabs
   - **Pending count badge** — Real-time amber badge showing number of pending suggestions in both desktop sidebar and mobile nav

5. **Suggestion submission script** — `scripts/submit-suggestion.ts`:
   - CLI tool for bots/Scarlet to submit proposals: `npx tsx scripts/submit-suggestion.ts --bot scalping --type param_change ...`
   - Also supports piped JSON via stdin: `echo '{"bot":"scalping",...}' | npx tsx scripts/submit-suggestion.ts --stdin`
   - Validates type and priority, computes expiry dates, submits to Convex
   - Types: param_change, strategy_toggle, risk_adjustment, observation
   - Priorities: low, medium, high, critical

6. **Cron job: expire stale suggestions** — Added to `convex/crons.ts`:
   - Runs daily at 6 AM PT (13:00 UTC)
   - Auto-expires pending suggestions past their expiresAt date
   - Records auto-expiry reason in reviewNote

**Files created:**
- `convex/botSuggestions.ts` — Queries + mutations (list, pendingCount, get, submit, approve, reject, expireStale)
- `app/suggestions/page.tsx` — Full suggestions management page
- `scripts/submit-suggestion.ts` — CLI submission tool for bots

**Files changed:**
- `convex/schema.ts` — Added `botSuggestions` table definition
- `convex/crons.ts` — Added daily stale suggestion expiry cron
- `components/layout/navigation.tsx` — Added Suggestions nav link with pending count badge

**Safety boundaries (explicit):**
- **Bots NEVER self-edit config.** They submit proposals only. All changes require Quaid's explicit approval.
- **No auto-apply step.** Approved suggestions are recorded in the audit trail but do NOT automatically write back to bot config files. Quaid applies changes manually (or a future Phase 6 could add safe writeback with confirmation).
- **Two-step approval** — clicking Approve/Reject opens a confirmation step with optional note, preventing accidental clicks.
- **Stale suggestion expiry** — old proposals auto-expire so the queue doesn't grow stale.
- **Full audit trail** — every suggestion records createdAt, reviewedAt, reviewNote, and status transitions.

**Data flow (Phase 5):**
```
Bot observes patterns → submit-suggestion.ts → Convex: botSuggestions (status: pending)
                                                       ↓ (real-time subscription)
                                                Dashboard /suggestions page
                                                       ↓ (Quaid reviews)
                                                approve() or reject() mutation
                                                       ↓
                                                Audit trail recorded (reviewedAt, reviewNote, status)
                                                       ↓ (if approved)
                                                Quaid manually applies config change to bot
```

**What was NOT built (deferred to Phase 6+):**
- Automated writeback of approved suggestions to bot config files — requires safe file-write layer + config reload signaling. Stopped at the correct safe boundary: approved suggestions are recorded but not auto-applied.
- AI-driven insight generation from journal/trade data — requires inference layer (local model or Claude call) to analyze patterns and auto-generate suggestions. The submission pipeline is ready for this.
- Weekly summary generator that distills daily journals → strategy-notes.md updates
- Windowed strategy performance tracking (7d/30d/90d) on the Strategies page
- Bot reading strategy-notes.md before trading decisions (bot-side integration, not dashboard)

### Phase 6: AI Insights + Safe Writeback (NEXT)

**Goal:** Add AI-powered analysis and optional safe writeback for approved suggestions.

- Weekly performance review cron: analyze last 7 days of journals → auto-generate observation-type suggestions
- AI insight generation: detect underperforming strategies, anomalous patterns, risk exposure drift
- Safe writeback layer: approved param_change suggestions can optionally write to bot config.json with:
  - Backup of current config before write
  - Dry-run mode showing diff before apply
  - Bot restart/reload signal after write
  - Rollback capability
- Strategy-notes.md auto-update from approved observations
- Windowed strategy performance tracking (7d/30d/90d) on Strategies page

---

## OUTSTANDING ITEMS

**Audit Date:** 2026-04-14
**Completion:** ~95% of the original BUILD_PLAN.md MVP + enhancement phases 1-5 are implemented.

The following items are mentioned in the plan but do not exist or differ from the spec. Items are grouped by priority.

### Critical (blocks production readiness)

_None._ The dashboard is functional as-is. All core pages render, data pipeline works, launchd jobs are installed, and Vercel deployment is configured.

### Important (planned features that were not built or differ from spec)

1. **`notes` table — Schema defined but no Convex functions or UI**
   - Plan Section 2 defines a `notes` table for "Notes & learnings log"
   - The table IS defined in `convex/schema.ts` (as part of the Phase 2 schema)
   - **MISSING:** `convex/notes.ts` — no queries or mutations for the notes table
   - **MISSING:** No UI page for notes (was deferred to Phase 2 per Section 8)
   - Where: `convex/notes.ts`, `app/notes/page.tsx`
   - Priority: Important (deferred to Phase 2)

2. **`alerts` table — Schema defined but no Convex functions or UI**
   - Plan Section 2 defines an `alerts` table for "Blocked trades / alerts"
   - The table IS defined in `convex/schema.ts` (as part of the Phase 2 schema)
   - **Wait:** Actually upon re-read, the `notes` and `alerts` tables are NOT in the actual `convex/schema.ts` file. They were in the plan's spec but never added to the real schema. The schema only has: trades, dailySnapshots, dailyAggregate, syncState, botJournals, botIncidents, botSuggestions.
   - Where: `convex/schema.ts` (add tables), `convex/notes.ts`, `convex/alerts.ts`, respective UI pages
   - Priority: Important (deferred to Phase 2 per Section 8)

3. **`lib/types.ts` — Type definitions file** -- COMPLETE
   - Plan Section 14 defines a comprehensive `lib/types.ts` with Trade, DailySnapshot, StrategyStats, KeyMetrics, DateRange, and DateRangePreset types
   - **COMPLETE:** `lib/types.ts` created with all type definitions (Trade, DailySnapshot, StrategyStats, KeyMetrics, DateRange, DateRangePreset). Implemented 2026-04-14 as part of Phase A.
   - Where: `/Users/kade/.openclaw/workspace/projects/trading-dashboard/lib/types.ts`

4. **`lib/hooks/useDateRange.ts` — Shared date range hook** -- COMPLETE
   - Plan Section 5 specifies shared state hooks
   - **COMPLETE:** `lib/hooks/useDateRange.ts` created with preset support (7D, 30D, 90D, YTD, All) and custom date range inputs. Used on Overview, Trades, Strategies, and Journal pages. Implemented 2026-04-14 as part of Phase A.
   - Note: `useBotFilter` was intentionally not extracted -- bot filter state remains inline per-page via `useState`, matching existing patterns.
   - Where: `lib/hooks/useDateRange.ts`

5. **PageHeader + DateRangePicker — Per-page header with date range filtering** -- COMPLETE
   - Plan Section 5 specifies a global header bar with bot selector + date range
   - **COMPLETE:** Implemented as `components/layout/page-header.tsx` (reusable page header) and `components/layout/date-range-picker.tsx` (date range with preset pills + custom date inputs). Applied to Overview, Trades, Strategies, and Journal pages. Implemented 2026-04-14 as part of Phase B.
   - Design decision: per-page independent state instead of global context, matching existing bot filter pattern.
   - Where: `components/layout/page-header.tsx`, `components/layout/date-range-picker.tsx`

6. **Separate component files for trades/strategies/calendar — Not extracted**
   - Plan Section 5 specifies:
     - `components/trades/TradeTable.tsx`, `TradeFilters.tsx`, `TradeRow.tsx`
     - `components/strategies/StrategyTable.tsx`, `StrategyBarChart.tsx`, `StrategyWinRate.tsx`
     - `components/calendar/PnlCalendar.tsx`
   - **MISSING:** These directories and files do not exist. All component logic is inlined directly into the page files (`app/trades/page.tsx`, `app/strategies/page.tsx`, `app/calendar/page.tsx`)
   - Where: `components/trades/`, `components/strategies/`, `components/calendar/`
   - Priority: Nice-to-have (functionality is identical; this is a code organization preference)

7. **`components/layout/Sidebar.tsx` and `MobileNav.tsx` — Merged into single file**
   - Plan specifies separate `Sidebar.tsx` and `MobileNav.tsx`
   - **Actual:** Both are combined into `components/layout/navigation.tsx` which renders both the desktop sidebar and mobile bottom nav
   - This is actually a better implementation (single source of truth for nav links)
   - Where: N/A (already handled)
   - Priority: N/A (improvement over spec)

8. **Settings page (`/settings`) — Not built**
   - Plan Section 5 specifies `app/settings/page.tsx` for "Sync status, bot config (Phase 2)"
   - **MISSING:** The directory and page do not exist
   - Where: `app/settings/page.tsx`
   - Description: Show sync status for each bot (last synced time, file count), bot configuration display
   - Priority: Nice-to-have (deferred to Phase 2 per plan)

9. **Sync status indicator** -- COMPLETE
   - Plan Section 8.6 and Section 9 specify: "Sync status indicator (last synced time in footer/settings)"
   - **COMPLETE:** `components/layout/sync-status.tsx` created, showing "Synced X min ago" at the bottom of the desktop sidebar. Color-coded dot (green < 30min, amber < 2hr, red > 2hr). Falls back to "No sync data" when no sync state exists. Implemented 2026-04-14 as part of Phase C.
   - Where: `components/layout/sync-status.tsx`, integrated into `components/layout/navigation.tsx`

10. **`app/favicon.ico` — Using default Next.js SVGs instead**
    - Plan Section 5 mentions `public/favicon.ico`
    - **MISSING:** No `favicon.ico` in `public/`. The `app/` directory has a `favicon.ico` (25KB, the default Next.js one). The `public/` directory has default SVGs only.
    - Wait: `app/favicon.ico` DOES exist (25KB) — this is fine for Next.js 15 which serves favicon from `app/`.
    - Priority: N/A (working correctly)

11. **Trade pagination — client-side, not cursor-based**
    - Plan Section 4 specifies cursor-based pagination via `cursor: v.optional(v.string())` arg on `trades.list`
    - **Actual:** The `trades.list` query fetches up to 500 trades at once, and pagination is done client-side (slicing in `useMemo`). No cursor parameter exists.
    - Where: `convex/trades.ts` and `app/trades/page.tsx`
    - Description: Implement true cursor-based pagination for trade queries to handle large datasets efficiently
    - Priority: Nice-to-have (works fine with current data volume; will matter at scale)

12. **Trade symbol search filter + date range** -- COMPLETE
    - Plan Section 8.2 specifies "Filters: bot, strategy, symbol, date range"
    - **COMPLETE:** Symbol search input with search icon added to Trades page filter bar. Date range picker (preset pills + custom dates) also added. Symbol search uses existing `trades.list` query `symbol` arg with case-insensitive substring matching. Implemented 2026-04-14 as part of Phase B.
    - Where: `app/trades/page.tsx`

13. **`convex.json` — Not present**
    - Plan Section 5 mentions `convex.json` as "Convex project config"
    - **Actual:** Not present. Convex config is in `.env.local` which is standard for Convex v1.x+
    - Priority: N/A (not needed with current Convex setup)

### Nice-to-have (cosmetic / organizational)

14. **`lib/constants.ts` color palette — Differs from spec**
    - Plan Section 6 defines a `COLORS` object with `bg.primary`, `bg.card`, `text.primary`, etc.
    - **Actual:** `lib/constants.ts` has `BOT_COLORS`, `STRATEGY_COLORS`, `BOT_LABELS`, `STRATEGY_META` — a different but functional structure. The background/text colors are handled via CSS variables in `globals.css` instead.
    - Priority: N/A (better implementation via CSS custom properties)

15. **`tailwind.config.ts` — Not present (Tailwind v4)**
    - Plan Section 5 lists `tailwind.config.ts`
    - **Actual:** Project uses Tailwind CSS v4 which configures via CSS (`globals.css`) and `postcss.config.mjs`. No `tailwind.config.ts` needed.
    - Priority: N/A (correct for Tailwind v4)

16. **`fillStatus` field — Optional vs required**
    - Plan Section 2 defines `fillStatus: v.string()` (required)
    - **Actual:** `fillStatus: v.optional(v.string())` — made optional because some trade logs lack this field
    - Priority: N/A (pragmatic deviation)

### Summary Table

| Category | Count | Details |
|----------|-------|---------|
| Fully complete | 47 items | See COMPLETE section in audit. Items 3, 4, 5, 9, 12 completed 2026-04-14 (Phases A-C). |
| Missing (Phase 2 deferred) | 3 items | notes table (#1), alerts table (#2), settings page (#8) |
| Missing (MVP spec) | 0 items | All MVP items now complete (date range, symbol filter, sync status, types) |
| Structural deviation | 2 items | inlined components (#6), client-side pagination (#11) |
| N/A (better than spec) | 4 items | Tailwind v4 CSS config, merged nav, optional fillStatus, CSS variables |

---

## 18. Outstanding Items Implementation Plan

**Created:** 2026-04-14
**Phases A-C Completed:** 2026-04-14 -- Date range filtering, symbol search, sync status, types, page headers all implemented and verified.
**Scope:** 10 actionable items from the Outstanding Items audit (items 1-6, 8-9, 11-12; excluding N/A items 7, 10, 13-16)
**Approach:** Incremental phases, each independently deployable, matching existing code patterns exactly

### Architecture Observations (from codebase research)

Before detailing the plan, here are the key patterns this implementation must follow:

1. **State management:** All filter state is `useState` inside page components. No global state, no context providers, no URL params. The `bot` filter is local per page.
2. **Convex query pattern:** `useQuery(api.module.function, { ...args })` with `"skip"` sentinel for conditional queries. All queries already accept `startDate`/`endDate` optional args.
3. **Component prop pattern:** Dashboard components accept `{ bot?: string }` — when undefined, they show combined data.
4. **Layout structure:** `app/layout.tsx` renders `<Navigation />` sidebar + `<main>` content area. No header bar exists between sidebar and content.
5. **UI library:** shadcn/ui v4 components in `components/ui/`. Available: `button`, `card`, `table`, `select`, `badge`, `skeleton`. Missing: `input`, `popover`, `calendar` (need to add for date picker).
6. **Styling:** Dark theme via CSS custom properties in `globals.css`. Tailwind v4 (CSS-based config). Colors in `lib/constants.ts`. Consistent `p-4 md:p-6 space-y-4 max-w-7xl mx-auto` page wrapper pattern.
7. **Filter UX patterns:** Overview/Journal/Suggestions use `BotFilter` pill buttons. Trades/Incidents use `Select` dropdowns. Date range picker would be a new pattern.

### Phase Overview

| Phase | Name | Items Covered | Est. Time | Priority |
|-------|------|---------------|-----------|----------|
| A | Foundation: Types + Shared Hooks | #3 (types.ts), #4 (useDateRange) | 1.5 hours | High |
| B | Filtering & UX: Date Range + Symbol + Header | #5 (header), #4 (useBotFilter), #12 (symbol filter) | 3 hours | High |
| C | Sync Status Indicator | #9 (sync status) | 0.5 hours | Medium |
| D | Phase 2 Features: Notes + Alerts + Settings | #1, #2, #8 | 4 hours | Low |
| E | Code Organization (Optional) | #6 (component extraction) | 2 hours | Low |
| F | Server-Side Pagination (Optional) | #11 (cursor pagination) | 1.5 hours | Low |

**Total estimated time: ~12.5 hours** (Phases A-C are the practical priority: ~5 hours)

---

### Phase A: Foundation — Types + Shared Hooks (1.5 hours)

**Goal:** Create `lib/types.ts` and `lib/hooks/useDateRange.ts` as building blocks for Phases B-D.

#### A1. Create `lib/types.ts` (Item #3)

**Complexity:** Simple
**Prerequisites:** None
**File:** `lib/types.ts` (new)

This file re-exports existing types from `constants.ts` and adds types inferred from Convex returns. It does NOT replace Convex-inferred types — it provides named aliases for use in components.

```typescript
// lib/types.ts

// Re-export from constants
export type { Bot, Strategy, StrategyCategory, StrategyMeta } from "./constants";

// Action types
export type Action = "BUY" | "SELL";

// Trade shape (matches convex/schema.ts trades table)
export interface Trade {
  _id: string;
  _creationTime: number;
  action: string;
  symbol: string;
  qty: number;
  price: number;
  reason: string;
  strategy: string;
  fillStatus?: string;
  timestamp: string;
  bot: string;
  date: string;
  pnl?: number;
  tradeKey: string;
}

// Daily snapshot shape
export interface DailySnapshot {
  _id: string;
  bot: string;
  date: string;
  equity: number;
  dayPnl: number;
  tradeCount: number;
  winCount: number;
  lossCount: number;
  openPositions?: number;
}

// Strategy stats (returned by stats.getStrategyStats)
export interface StrategyStats {
  strategy: string;
  bot: string;
  totalTrades: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  avgWin: number;
  avgLoss: number;
  profitFactor: number;
  totalPnl: number;
}

// Key metrics (returned by stats.getKeyMetrics)
export interface KeyMetrics {
  totalEquity: number;
  totalPnl: number;
  bestDay: { date: string; pnl: number } | null;
  worstDay: { date: string; pnl: number } | null;
  maxDrawdown: number;
  maxDrawdownDollar: number;
  currentStreak: { type: "win" | "loss"; days: number };
  sharpeRatio: number | null;
  totalTrades: number;
  overallWinRate: number;
}

// Date range for global filter
export interface DateRange {
  start: string;  // YYYY-MM-DD
  end: string;    // YYYY-MM-DD
}

export type DateRangePreset = "7d" | "30d" | "90d" | "ytd" | "all";
```

**Testing:** TypeScript compilation check. No runtime behavior change.

#### A2. Create `lib/hooks/useDateRange.ts` (Item #4, partial)

**Complexity:** Medium
**Prerequisites:** A1
**File:** `lib/hooks/useDateRange.ts` (new)

A hook that manages date range state with preset support. Uses `useState` internally (matching existing patterns — no global state). Returns `{ dateRange, setDateRange, preset, setPreset, startDate, endDate }` where `startDate`/`endDate` are the string values to pass to Convex queries.

```typescript
// lib/hooks/useDateRange.ts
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
    case "7d":  start = format(subDays(today, 7), "yyyy-MM-dd"); break;
    case "30d": start = format(subDays(today, 30), "yyyy-MM-dd"); break;
    case "90d": start = format(subDays(today, 90), "yyyy-MM-dd"); break;
    case "ytd": start = format(startOfYear(today), "yyyy-MM-dd"); break;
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
    setCustomRange(range);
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
```

**Testing:** Import hook in a test page, verify preset calculations return correct date strings.

---

### Phase B: Filtering & UX — Date Range Picker + Symbol Filter + Header (3 hours)

**Goal:** Add date range selector to the main layout area, symbol search to trades page, and optionally refactor bot filter.

#### B1. Install shadcn/ui popover + calendar components

**Complexity:** Simple
**Prerequisites:** None (can run in parallel with Phase A)

```bash
npx shadcn@latest add popover calendar input
```

This gives us `components/ui/popover.tsx`, `components/ui/calendar.tsx`, and `components/ui/input.tsx`. The calendar component uses `react-day-picker` internally.

**Decision needed:** The project uses shadcn v4 with `@base-ui/react`. Need to verify that `npx shadcn@latest add calendar` works with the current setup, or if a simpler date-input approach (two `<input type="date">` fields) would be more practical. The simpler approach avoids adding `react-day-picker` as a dependency.

**Recommended approach:** Start with the simple native date inputs (`<input type="date" />`), styled to match the dark theme. This avoids adding 2 new dependencies (`react-day-picker`, `@radix-ui/react-popover`) and matches the lean dependency philosophy. Can upgrade to a calendar popover later if desired.

#### B2. Create `components/layout/date-range-picker.tsx` (Items #4, #5)

**Complexity:** Medium
**Prerequisites:** A2, B1
**File:** `components/layout/date-range-picker.tsx` (new)

A compact date range picker component with preset pills + optional custom date inputs. This component is self-contained and receives its state from the parent (via `useDateRange` hook).

```typescript
// components/layout/date-range-picker.tsx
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
      {/* Custom date inputs — hidden on mobile for space */}
      <div className="hidden sm:flex items-center gap-1.5 text-xs">
        <input
          type="date"
          value={dateRange?.start ?? ""}
          onChange={(e) => {
            if (e.target.value && dateRange?.end) {
              onCustomRangeChange({ start: e.target.value, end: dateRange.end });
            }
          }}
          className="bg-secondary/50 border border-border rounded-md px-2 py-1 text-xs text-foreground"
        />
        <span className="text-muted-foreground">to</span>
        <input
          type="date"
          value={dateRange?.end ?? ""}
          onChange={(e) => {
            if (e.target.value && dateRange?.start) {
              onCustomRangeChange({ start: dateRange.start, end: e.target.value });
            }
          }}
          className="bg-secondary/50 border border-border rounded-md px-2 py-1 text-xs text-foreground"
        />
      </div>
    </div>
  );
}
```

#### B3. Create `components/layout/page-header.tsx` (Item #5)

**Complexity:** Medium
**Prerequisites:** B2
**File:** `components/layout/page-header.tsx` (new)

**Design Decision:** Rather than adding a fixed header bar between the sidebar and content (which would require restructuring `layout.tsx`), the better approach is a **reusable page header component** that each page can use at the top of its content area. This matches the current pattern where each page controls its own filters and keeps the layout simple.

This component replaces the ad-hoc `<div className="flex items-center justify-between ...">` headers currently in each page.

```typescript
// components/layout/page-header.tsx
"use client";

import { ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  icon?: ReactNode;
  actions?: ReactNode;       // Right side (export button, etc.)
  filters?: ReactNode;       // Below title row (date picker, bot filter, etc.)
}

export function PageHeader({ title, icon, actions, filters }: PageHeaderProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-2">
          {icon}
          <h2 className="text-lg font-semibold">{title}</h2>
        </div>
        {actions}
      </div>
      {filters && <div className="flex flex-wrap items-center gap-3">{filters}</div>}
    </div>
  );
}
```

#### B4. Integrate date range into Overview page (Item #5)

**Complexity:** Simple
**Prerequisites:** A2, B2, B3
**File:** `app/page.tsx` (modify)

Changes:
- Import `useDateRange` hook
- Import `DateRangePicker` and `PageHeader`
- Pass `startDate`/`endDate` to child components
- Child components already accept these args in their Convex queries (`snapshots.getEquityCurve`, `snapshots.getDailyPnl` accept `startDate`/`endDate`), but the overview `MetricsCards` component calls `stats.getKeyMetrics` which does NOT have date range args. Need to either:
  - (a) Add `startDate`/`endDate` to `stats.getKeyMetrics` query, or
  - (b) Only apply date range to charts, not metrics cards

**Recommended:** Option (a) — add date range filtering to `stats.getKeyMetrics`.

Changes to `app/page.tsx`:
```typescript
export default function DashboardPage() {
  const [bot, setBot] = useState("all");
  const { startDate, endDate, preset, setPreset, dateRange, setCustomRange } = useDateRange();

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
      <PageHeader
        title="Overview"
        filters={
          <>
            <BotFilter value={bot} onChange={setBot} />
            <DateRangePicker
              preset={preset}
              dateRange={dateRange}
              onPresetChange={setPreset}
              onCustomRangeChange={setCustomRange}
            />
          </>
        }
      />
      <MetricsCards bot={bot === "all" ? undefined : bot} startDate={startDate} endDate={endDate} />
      {/* ... charts get startDate/endDate too ... */}
    </div>
  );
}
```

Changes to dashboard components (`MetricsCards`, `EquityCurve`, `DailyPnlChart`, `RecentTrades`):
- Add `startDate?: string` and `endDate?: string` to their props
- Pass through to their Convex query calls

Changes to `convex/stats.ts` `getKeyMetrics`:
- Add `startDate` and `endDate` optional args (same pattern as `getStrategyStats`)
- Filter snapshots/aggregates by date range before computing metrics

#### B5. Integrate date range into Trades page

**Complexity:** Simple
**Prerequisites:** A2, B2
**File:** `app/trades/page.tsx` (modify)

The `trades.list` Convex query already accepts `startDate` and `endDate` args. Just need to:
- Add `useDateRange` hook
- Add `DateRangePicker` to the filters section
- Pass `startDate`/`endDate` to the query

#### B6. Add symbol search filter to Trades page (Item #12)

**Complexity:** Simple
**Prerequisites:** B1 (need `input.tsx` component, or use plain `<input>`)
**File:** `app/trades/page.tsx` (modify)

The `trades.list` Convex query already accepts a `symbol` arg with case-insensitive substring matching. Just need to add an input field to the filter bar.

```typescript
// In the filters section of app/trades/page.tsx
const [symbol, setSymbol] = useState("");

// In the query call
const trades = useQuery(api.trades.list, {
  bot: bot === "all" ? undefined : bot,
  strategy: strategy === "all" ? undefined : strategy,
  symbol: symbol.trim() || undefined,
  startDate,
  endDate,
  limit: 500,
});

// In the filter JSX (after the Select dropdowns)
<input
  type="text"
  placeholder="Search symbol..."
  value={symbol}
  onChange={(e) => { setSymbol(e.target.value); setPage(0); }}
  className="bg-secondary/50 border border-border rounded-md px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground w-36 focus:outline-none focus:ring-1 focus:ring-primary"
/>
```

#### B7. Integrate date range into other pages

**Complexity:** Simple
**Prerequisites:** A2, B2
**Files:** `app/strategies/page.tsx`, `app/journal/page.tsx` (modify)

Both pages' Convex queries already accept `startDate`/`endDate`. Add the `useDateRange` hook and `DateRangePicker` to each.

For `app/calendar/page.tsx` — the calendar already has its own month-based navigation, so a global date range picker would be redundant here. Skip this page.

For `app/incidents/page.tsx` and `app/suggestions/page.tsx` — these pages have their own filter patterns and don't have date range args in their queries. Could optionally add date range filtering later, but it is lower priority.

**Testing for Phase B:**
- Verify date range presets correctly filter data on Overview, Trades, Strategies, Journal
- Verify custom date range inputs work
- Verify symbol search on Trades page filters correctly
- Verify mobile responsiveness (date range pills should wrap, custom inputs hidden on small screens)
- Verify "All" preset shows all data (no date filtering)

---

### Phase C: Sync Status Indicator (0.5 hours)

**Goal:** Show last sync time for each bot somewhere in the dashboard UI.

#### C1. Create `components/layout/sync-status.tsx` (Item #9)

**Complexity:** Simple
**Prerequisites:** None
**File:** `components/layout/sync-status.tsx` (new)

The `syncState.getStatus` query already exists and returns an array of `{ bot, lastSyncedFile, lastSyncedTimestamp, lastSyncAt }` objects. Just need a component to consume it.

**Placement decision:** Add it to the bottom of the desktop sidebar (inside `navigation.tsx`), showing a compact "Last synced: X min ago" indicator. On mobile, it would be accessible from a future settings page.

```typescript
// components/layout/sync-status.tsx
"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { formatDistanceToNow } from "date-fns";

export function SyncStatus() {
  const syncState = useQuery(api.syncState.getStatus, {});

  if (!syncState || syncState.length === 0) return null;

  // Find the most recent sync across all bots
  const latest = syncState.reduce((a, b) =>
    a.lastSyncAt > b.lastSyncAt ? a : b
  );

  const timeAgo = formatDistanceToNow(new Date(latest.lastSyncAt), { addSuffix: true });

  return (
    <div className="px-4 py-3 border-t border-border">
      <div className="flex items-center gap-2">
        <div className="size-1.5 rounded-full bg-green-400 animate-pulse" />
        <p className="text-[10px] text-muted-foreground">
          Synced {timeAgo}
        </p>
      </div>
    </div>
  );
}
```

#### C2. Add SyncStatus to sidebar (Item #9)

**Complexity:** Simple
**Prerequisites:** C1
**File:** `components/layout/navigation.tsx` (modify)

Add `<SyncStatus />` at the bottom of the desktop sidebar, after the `<nav>` element:

```typescript
// In navigation.tsx, inside the <aside> element
<aside className="hidden md:flex md:w-56 md:flex-col border-r border-border bg-sidebar">
  {/* ... existing content ... */}
  <nav className="flex-1 px-2 space-y-0.5">
    {/* ... nav links ... */}
  </nav>
  <SyncStatus />  {/* <-- Add here */}
</aside>
```

**Testing:** Verify the sync indicator shows at the bottom of the sidebar. Verify the time format is correct ("2 minutes ago", "1 hour ago", etc.). Verify it does not render when no sync data exists.

---

### Phase D: Phase 2 Features — Notes, Alerts, Settings (4 hours)

**Goal:** Build the deferred Phase 2 features: notes table, alerts table, and settings page.

**Important:** These are marked as "Phase 2 deferred" in the original plan and are lower priority than Phases A-C. They should only be built after the higher priority items are complete and tested.

#### D1. Add notes and alerts tables to schema (Items #1, #2)

**Complexity:** Simple
**Prerequisites:** None
**File:** `convex/schema.ts` (modify)

Add to the schema (matching the original BUILD_PLAN Section 2 spec):

```typescript
// Add after botSuggestions table definition

// ── Phase 2: Notes & Alerts ──

// Trading notes and learnings log
notes: defineTable({
  date: v.string(),           // YYYY-MM-DD
  bot: v.optional(v.string()), // optional — some notes are general
  strategy: v.optional(v.string()),
  title: v.string(),
  content: v.string(),         // markdown content
  tags: v.optional(v.array(v.string())),
  createdAt: v.string(),       // ISO timestamp
  updatedAt: v.optional(v.string()),
})
  .index("by_date", ["date"])
  .index("by_bot", ["bot"]),

// Blocked trades / system alerts
alerts: defineTable({
  bot: v.string(),
  date: v.string(),
  type: v.string(),            // "blocked_trade" | "risk_limit" | "system_error" | "margin_call"
  severity: v.string(),        // "info" | "warning" | "critical"
  title: v.string(),
  detail: v.string(),
  symbol: v.optional(v.string()),
  resolved: v.boolean(),
  resolvedAt: v.optional(v.string()),
  createdAt: v.string(),
})
  .index("by_date", ["date"])
  .index("by_bot", ["bot"])
  .index("by_resolved", ["resolved"]),
```

#### D2. Create `convex/notes.ts` (Item #1)

**Complexity:** Simple
**Prerequisites:** D1
**File:** `convex/notes.ts` (new)

Following the exact pattern from `convex/botJournals.ts`:

```typescript
// convex/notes.ts
import { v } from "convex/values";
import { query, mutation } from "./_generated/server";

export const list = query({
  args: {
    bot: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 50;
    let notes;
    if (args.bot && args.bot !== "all") {
      notes = await ctx.db.query("notes")
        .withIndex("by_bot", (q) => q.eq("bot", args.bot!))
        .collect();
    } else {
      notes = await ctx.db.query("notes").collect();
    }
    notes.sort((a, b) => b.date.localeCompare(a.date));
    return notes.slice(0, limit);
  },
});

export const create = mutation({
  args: {
    date: v.string(),
    bot: v.optional(v.string()),
    strategy: v.optional(v.string()),
    title: v.string(),
    content: v.string(),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("notes", {
      ...args,
      createdAt: new Date().toISOString(),
    });
  },
});

export const update = mutation({
  args: {
    id: v.id("notes"),
    title: v.optional(v.string()),
    content: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const { id, ...fields } = args;
    await ctx.db.patch(id, {
      ...fields,
      updatedAt: new Date().toISOString(),
    });
  },
});

export const remove = mutation({
  args: { id: v.id("notes") },
  handler: async (ctx, args) => {
    await ctx.db.delete(args.id);
  },
});
```

#### D3. Create `convex/alerts.ts` (Item #2)

**Complexity:** Simple
**Prerequisites:** D1
**File:** `convex/alerts.ts` (new)

Same pattern as notes:

```typescript
// convex/alerts.ts
import { v } from "convex/values";
import { query, mutation } from "./_generated/server";

export const list = query({
  args: {
    bot: v.optional(v.string()),
    resolved: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 100;
    let alerts;
    if (args.bot && args.bot !== "all") {
      alerts = await ctx.db.query("alerts")
        .withIndex("by_bot", (q) => q.eq("bot", args.bot!))
        .collect();
    } else {
      alerts = await ctx.db.query("alerts").collect();
    }
    if (args.resolved !== undefined) {
      alerts = alerts.filter((a) => a.resolved === args.resolved);
    }
    alerts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return alerts.slice(0, limit);
  },
});

export const create = mutation({
  args: {
    bot: v.string(),
    date: v.string(),
    type: v.string(),
    severity: v.string(),
    title: v.string(),
    detail: v.string(),
    symbol: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("alerts", {
      ...args,
      resolved: false,
      createdAt: new Date().toISOString(),
    });
  },
});

export const resolve = mutation({
  args: { id: v.id("alerts") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.id, {
      resolved: true,
      resolvedAt: new Date().toISOString(),
    });
  },
});
```

#### D4. Create `app/notes/page.tsx` (Item #1)

**Complexity:** Medium
**Prerequisites:** D2
**File:** `app/notes/page.tsx` (new)

A notes page following the Journal page pattern (expandable cards, bot filter). Includes a form to add new notes.

Key features:
- List of notes sorted by date descending
- Bot filter pill buttons
- "Add Note" form (title, content textarea, optional bot/strategy/tags)
- Expand/collapse to see full content
- Edit and delete actions

#### D5. Create `app/alerts/page.tsx` (Item #2)

**Complexity:** Medium
**Prerequisites:** D3
**File:** `app/alerts/page.tsx` (new)

An alerts page following the Incidents page pattern (table with filters). Shows blocked trades and system alerts.

Key features:
- Summary cards (total, unresolved, by severity)
- Bot filter + severity filter + resolved/unresolved toggle
- Table with bot, date, type, severity, title, symbol columns
- "Resolve" button for unresolved alerts
- Mobile card layout

#### D6. Create `app/settings/page.tsx` (Item #8)

**Complexity:** Medium
**Prerequisites:** C1 (sync status component)
**File:** `app/settings/page.tsx` (new)

A settings page showing sync status for each bot and system configuration.

Key features:
- Per-bot sync status cards (last synced file, timestamp, time ago)
- Bot configuration display (read-only — strategies per bot, from constants)
- System info (Convex deployment URL, dashboard version)
- Link to Convex dashboard for data management

#### D7. Add Notes, Alerts, Settings to navigation

**Complexity:** Simple
**Prerequisites:** D4, D5, D6
**File:** `components/layout/navigation.tsx` (modify)

Add new nav links:
```typescript
const links = [
  // ... existing links ...
  { href: "/notes", label: "Notes", icon: StickyNote },
  { href: "/alerts", label: "Alerts", icon: Bell },
  { href: "/settings", label: "Settings", icon: Settings },
];
```

**Note:** Adding 3 more items to the mobile bottom nav would make it crowded (currently 7 items). Consider grouping Notes/Alerts under a "More" menu on mobile, or using a scrollable bottom nav.

**Testing for Phase D:**
- Deploy schema changes to Convex dev (`npx convex dev`)
- Verify notes CRUD: create, list, update, delete
- Verify alerts CRUD: create, list, resolve
- Verify settings page shows accurate sync data
- Verify new nav items appear in sidebar and mobile nav

---

### Phase E: Code Organization — Component Extraction (2 hours, Optional)

**Goal:** Extract inline page code into separate component files for maintainability.

**Important:** This phase provides zero user-facing value. It is purely a code organization improvement. Only do this if the pages become unwieldy or if multiple developers need to work on the same page simultaneously. The current single-file-per-page approach is perfectly fine for a personal dashboard.

#### E1. Extract trade table components (Item #6)

**Files to create:**
- `components/trades/trade-table.tsx` — Desktop table + mobile cards (extracted from `app/trades/page.tsx` lines 142-271)
- `components/trades/trade-filters.tsx` — Bot/strategy/symbol/date-range filters (extracted from lines 101-130 + new filters)
- `components/trades/trade-row.tsx` — Single desktop table row

**Approach:** Move JSX + related logic into components. Page file becomes a thin wrapper:
```typescript
export default function TradesPage() {
  // State hooks...
  return (
    <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
      <PageHeader title="Trade History" actions={<ExportButton />} />
      <TradeFilters bot={bot} strategy={strategy} symbol={symbol} ... />
      <TradeTable trades={paginatedTrades} />
      <Pagination page={page} totalPages={totalPages} ... />
    </div>
  );
}
```

#### E2. Extract strategy components (Item #6)

**Files to create:**
- `components/strategies/strategy-table.tsx` — Strategy stats table per category
- `components/strategies/strategy-chart.tsx` — P&L and win rate bar charts

#### E3. Extract calendar component (Item #6)

**Files to create:**
- `components/calendar/pnl-calendar.tsx` — Calendar grid + color logic

---

### Phase F: Server-Side Pagination (1.5 hours, Optional)

**Goal:** Replace client-side pagination with cursor-based Convex pagination.

**Important:** The current approach (fetch 500, slice client-side) works fine for the current data volume (~150-500 trades). Server-side pagination only matters when trade count exceeds ~5,000. This is a scalability improvement, not a functional change.

#### F1. Add cursor-based pagination to `trades.list` (Item #11)

**File:** `convex/trades.ts` (modify)

Replace the current `collect()` + `slice()` with Convex's `.paginate()` method:

```typescript
export const listPaginated = query({
  args: {
    bot: v.optional(v.string()),
    strategy: v.optional(v.string()),
    symbol: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    let q;
    if (args.bot && args.bot !== "all") {
      q = ctx.db.query("trades")
        .withIndex("by_bot", (i) => i.eq("bot", args.bot!));
    } else {
      q = ctx.db.query("trades");
    }
    const results = await q.order("desc").paginate(args.paginationOpts);
    // Client-side filter for strategy/symbol/dates
    // (Convex paginate only works with the index, additional filters
    //  must be applied post-fetch — this is a Convex limitation)
    return {
      ...results,
      page: results.page.filter((t) => {
        if (args.strategy && args.strategy !== "all" && t.strategy !== args.strategy) return false;
        if (args.symbol && !t.symbol.toLowerCase().includes(args.symbol.toLowerCase())) return false;
        if (args.startDate && t.date < args.startDate) return false;
        if (args.endDate && t.date > args.endDate) return false;
        return true;
      }),
    };
  },
});
```

#### F2. Update trades page to use `usePaginatedQuery`

**File:** `app/trades/page.tsx` (modify)

Replace `useQuery` with Convex's `usePaginatedQuery` hook:

```typescript
import { usePaginatedQuery } from "convex/react";

const { results, status, loadMore } = usePaginatedQuery(
  api.trades.listPaginated,
  { bot: bot === "all" ? undefined : bot, strategy, symbol },
  { initialNumItems: 50 }
);
```

**Note:** Cursor-based pagination with post-fetch filtering can result in pages with fewer items than expected when many items are filtered out. For now, this is acceptable. A more robust solution would require compound indexes or a different query architecture.

---

### Dependency Graph

```
Phase A ──→ Phase B (A2 required for B2-B7)
             ↓
Phase C (independent — can be done in parallel with B)
             ↓
Phase D (independent — can be done after A+B or in parallel)
             ↓
Phase E (depends on B being complete, since extracted components need final props)
             ↓
Phase F (independent — can be done anytime)
```

### Recommended Implementation Order

1. **Phase A** (1.5h) — Foundation. Must be done first as B depends on it.
2. **Phase B** (3h) — Highest user-facing value. Date range filtering is the #1 missing feature.
3. **Phase C** (0.5h) — Quick win, low risk, independent.
4. **Phase D** (4h) — Phase 2 features. Only if time allows.
5. **Phase E** (2h) — Optional. Only if pages get too large.
6. **Phase F** (1.5h) — Optional. Only when data volume justifies it.

### Files Created (Summary)

| File | Phase | Type |
|------|-------|------|
| `lib/types.ts` | A | New |
| `lib/hooks/useDateRange.ts` | A | New |
| `components/layout/date-range-picker.tsx` | B | New |
| `components/layout/page-header.tsx` | B | New |
| `components/layout/sync-status.tsx` | C | New |
| `convex/notes.ts` | D | New |
| `convex/alerts.ts` | D | New |
| `app/notes/page.tsx` | D | New |
| `app/alerts/page.tsx` | D | New |
| `app/settings/page.tsx` | D | New |

### Files Modified (Summary)

| File | Phase | Changes |
|------|-------|---------|
| `app/page.tsx` | B | Add date range hook + picker to overview |
| `app/trades/page.tsx` | B | Add date range + symbol search filter |
| `app/strategies/page.tsx` | B | Add date range hook + picker |
| `app/journal/page.tsx` | B | Add date range hook + picker |
| `convex/schema.ts` | D | Add notes + alerts tables |
| `convex/stats.ts` | B | Add startDate/endDate to getKeyMetrics |
| `components/layout/navigation.tsx` | C, D | Add SyncStatus; add nav links for notes/alerts/settings |
| `components/dashboard/metrics-cards.tsx` | B | Accept + pass startDate/endDate |
| `components/dashboard/equity-curve.tsx` | B | Accept + pass startDate/endDate |
| `components/dashboard/daily-pnl-chart.tsx` | B | Accept + pass startDate/endDate |
| `components/dashboard/recent-trades.tsx` | B | Accept + pass startDate/endDate |

### Decisions Needed Before Implementation

1. **Date picker UI approach:** Native `<input type="date">` (simple, no deps) vs shadcn Calendar popover (richer UX, adds `react-day-picker` dep). **Recommendation: native inputs first.**

2. **Mobile nav overflow:** Adding Notes, Alerts, Settings brings mobile bottom nav to 10 items. Options:
   - (a) Scrollable bottom nav
   - (b) "More" overflow menu with less-used items
   - (c) Keep only top 5-6 items in mobile nav, rest accessible via sidebar toggle
   **Recommendation: (b) — add a "More" icon that shows Notes/Alerts/Settings.**

3. **Date range scope:** Should the date range be global (shared across all pages via URL params or context) or per-page (independent `useDateRange()` per page)?
   **Recommendation: per-page.** This matches the existing bot filter pattern and avoids unnecessary re-renders. Users navigating between pages likely want independent filters.

4. **getKeyMetrics date range:** The metrics cards on Overview currently show all-time stats. Adding date range filtering would change "Total P&L" to "Period P&L", "Best Day" to "Best Day in Period", etc. This changes the semantic meaning. Should we:
   - (a) Apply date range to metrics cards (consistent but might confuse)
   - (b) Only apply date range to charts, keep metrics all-time
   **Recommendation: (a) — apply everywhere for consistency, but add a subtitle like "Last 30 days" to clarify.**

### Total Estimated Implementation Time

| Phase | Time | Cumulative |
|-------|------|------------|
| Phase A: Foundation | 1.5h | 1.5h |
| Phase B: Filtering & UX | 3.0h | 4.5h |
| Phase C: Sync Status | 0.5h | 5.0h |
| Phase D: Phase 2 Features | 4.0h | 9.0h |
| Phase E: Code Organization | 2.0h | 11.0h |
| Phase F: Pagination | 1.5h | 12.5h |
| **Phases A-C (recommended MVP)** | **5.0h** | — |
