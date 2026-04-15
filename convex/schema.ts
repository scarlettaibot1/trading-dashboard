import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  trades: defineTable({
    action: v.string(),
    symbol: v.string(),
    qty: v.number(),
    price: v.number(),
    reason: v.string(),
    strategy: v.string(),
    fillStatus: v.optional(v.string()),
    timestamp: v.string(),
    bot: v.string(),
    date: v.string(),
    pnl: v.optional(v.number()),
    tradeKey: v.string(),
  })
    .index("by_tradeKey", ["tradeKey"])
    .index("by_date", ["date"])
    .index("by_bot", ["bot"])
    .index("by_strategy", ["strategy"])
    .index("by_symbol", ["symbol"])
    .index("by_bot_date", ["bot", "date"])
    .index("by_bot_strategy", ["bot", "strategy"]),

  dailySnapshots: defineTable({
    bot: v.string(),
    date: v.string(),
    equity: v.number(),
    dayPnl: v.number(),
    tradeCount: v.number(),
    winCount: v.number(),
    lossCount: v.number(),
    openPositions: v.optional(v.number()),
  })
    .index("by_bot_date", ["bot", "date"])
    .index("by_date", ["date"]),

  dailyAggregate: defineTable({
    date: v.string(),
    totalEquity: v.number(),
    totalPnl: v.number(),
    totalTrades: v.number(),
    totalWins: v.number(),
    totalLosses: v.number(),
  }).index("by_date", ["date"]),

  syncState: defineTable({
    bot: v.string(),
    lastSyncedFile: v.string(),
    lastSyncedTimestamp: v.string(),
    lastSyncAt: v.string(),
  }).index("by_bot", ["bot"]),

  // ── Phase 3: Bot Memory Ingestion ──

  // Daily bot journal summaries (ingested from markdown)
  botJournals: defineTable({
    bot: v.string(), // "scalping" | "swing" | "intraday"
    date: v.string(), // "2026-04-14"
    dayOfWeek: v.string(), // "Monday", "Tuesday", etc.
    tradeCount: v.number(),
    buyCount: v.number(),
    sellCount: v.number(),
    estimatedPnl: v.optional(v.number()),
    equity: v.optional(v.number()),
    symbols: v.array(v.string()), // ["AMD", "TSLA"]
    strategies: v.array(v.string()), // strategies active that day
    incidentCount: v.number(), // how many incidents that day
    rawMarkdown: v.string(), // full journal markdown for detail view
    syncedAt: v.string(), // ISO timestamp of ingestion
  })
    .index("by_bot_date", ["bot", "date"])
    .index("by_bot", ["bot"])
    .index("by_date", ["date"]),

  // Individual bot incidents (ingested from markdown)
  botIncidents: defineTable({
    bot: v.string(), // "scalping" | "swing" | "intraday"
    date: v.string(), // "2026-04-14"
    category: v.string(), // "margin_warning", "orphaned_position", "phantom_state", etc.
    timestamp: v.string(), // incident timestamp from log
    detail: v.string(), // raw log line
    symbol: v.optional(v.string()), // extracted symbol if present
    syncedAt: v.string(), // ISO timestamp of ingestion
  })
    .index("by_bot_date", ["bot", "date"])
    .index("by_bot", ["bot"])
    .index("by_date", ["date"])
    .index("by_category", ["category"])
    .index("by_bot_category", ["bot", "category"]),

  // ── Phase 5: Self-Improving Loop — Bot Suggestions ──

  // Bot-proposed parameter changes or observations.
  // Bots NEVER self-edit — they submit proposals here for human review.
  botSuggestions: defineTable({
    bot: v.string(), // "scalping" | "swing" | "intraday"
    strategy: v.optional(v.string()), // target strategy, if applicable
    type: v.string(), // "param_change" | "strategy_toggle" | "risk_adjustment" | "observation"
    title: v.string(), // short human-readable title
    description: v.string(), // detailed explanation with evidence
    evidence: v.string(), // data/stats backing the suggestion (markdown)
    currentValue: v.optional(v.string()), // current param value (stringified)
    proposedValue: v.optional(v.string()), // proposed new value (stringified)
    configPath: v.optional(v.string()), // config key path, e.g. "strategies.VWAPBounce.max_position_size"
    priority: v.string(), // "low" | "medium" | "high" | "critical"
    status: v.string(), // "pending" | "approved" | "rejected" | "expired"
    reviewedAt: v.optional(v.string()), // ISO timestamp of review
    reviewNote: v.optional(v.string()), // Quaid's note on why approved/rejected
    createdAt: v.string(), // ISO timestamp of submission
    expiresAt: v.optional(v.string()), // optional expiry (stale suggestions auto-expire)
  })
    .index("by_status", ["status"])
    .index("by_bot", ["bot"])
    .index("by_bot_status", ["bot", "status"])
    .index("by_createdAt", ["createdAt"]),
});
