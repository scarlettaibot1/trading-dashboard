import { v } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";

export const getEquityCurve = query({
  args: {
    bot: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.bot && args.bot !== "all") {
      let snapshots = await ctx.db
        .query("dailySnapshots")
        .withIndex("by_bot_date", (q) => q.eq("bot", args.bot!))
        .collect();

      if (args.startDate) {
        snapshots = snapshots.filter((s) => s.date >= args.startDate!);
      }
      if (args.endDate) {
        snapshots = snapshots.filter((s) => s.date <= args.endDate!);
      }

      return snapshots.sort((a, b) => a.date.localeCompare(b.date));
    }

    // Return all bot snapshots grouped by date for combined view
    const allSnapshots = await ctx.db.query("dailySnapshots").collect();
    let filtered = allSnapshots;
    if (args.startDate) {
      filtered = filtered.filter((s) => s.date >= args.startDate!);
    }
    if (args.endDate) {
      filtered = filtered.filter((s) => s.date <= args.endDate!);
    }
    return filtered.sort((a, b) => a.date.localeCompare(b.date));
  },
});

export const getDailyPnl = query({
  args: {
    bot: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.bot && args.bot !== "all") {
      // Per-bot daily P&L from dailySnapshots
      let snapshots = await ctx.db
        .query("dailySnapshots")
        .withIndex("by_bot_date", (q) => q.eq("bot", args.bot!))
        .collect();

      if (args.startDate) {
        snapshots = snapshots.filter((s) => s.date >= args.startDate!);
      }
      if (args.endDate) {
        snapshots = snapshots.filter((s) => s.date <= args.endDate!);
      }

      return snapshots
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((s) => ({
          date: s.date,
          totalPnl: s.dayPnl,
          totalTrades: s.tradeCount,
          totalWins: s.winCount,
          totalLosses: s.lossCount,
        }));
    }

    // Combined view from dailyAggregate
    let aggregates = await ctx.db.query("dailyAggregate").collect();

    if (args.startDate) {
      aggregates = aggregates.filter((a) => a.date >= args.startDate!);
    }
    if (args.endDate) {
      aggregates = aggregates.filter((a) => a.date <= args.endDate!);
    }

    return aggregates.sort((a, b) => a.date.localeCompare(b.date));
  },
});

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
      .withIndex("by_bot_date", (q) =>
        q.eq("bot", args.bot).eq("date", args.date)
      )
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, args);
    } else {
      await ctx.db.insert("dailySnapshots", args);
    }
  },
});

export const upsertAggregate = mutation({
  args: {
    date: v.string(),
    totalEquity: v.number(),
    totalPnl: v.number(),
    totalTrades: v.number(),
    totalWins: v.number(),
    totalLosses: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("dailyAggregate")
      .withIndex("by_date", (q) => q.eq("date", args.date))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, args);
    } else {
      await ctx.db.insert("dailyAggregate", args);
    }
  },
});

export const recalculateToday = internalMutation({
  handler: async (ctx) => {
    // Get today's date in ET
    const now = new Date();
    const etFormatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const today = etFormatter.format(now);

    const bots = ["scalping", "swing", "intraday"];
    let totalPnl = 0;
    let totalTrades = 0;
    let totalWins = 0;
    let totalLosses = 0;

    for (const bot of bots) {
      const trades = await ctx.db
        .query("trades")
        .withIndex("by_bot_date", (q) => q.eq("bot", bot).eq("date", today))
        .collect();

      const sells = trades.filter(
        (t) => t.action === "SELL" && t.pnl !== undefined
      );
      const dayPnl = sells.reduce((sum, t) => sum + (t.pnl ?? 0), 0);
      const wins = sells.filter((t) => (t.pnl ?? 0) > 0).length;
      const losses = sells.filter((t) => (t.pnl ?? 0) <= 0).length;

      // Get previous snapshot to calculate equity
      const allSnapshots = await ctx.db
        .query("dailySnapshots")
        .withIndex("by_bot_date", (q) => q.eq("bot", bot))
        .collect();
      const prevSnapshots = allSnapshots
        .filter((s) => s.date < today)
        .sort((a, b) => b.date.localeCompare(a.date));
      const prevEquity = prevSnapshots[0]?.equity ?? 100000;
      const equity = prevEquity + dayPnl;

      // Upsert snapshot
      const existing = await ctx.db
        .query("dailySnapshots")
        .withIndex("by_bot_date", (q) =>
          q.eq("bot", bot).eq("date", today)
        )
        .first();
      if (existing) {
        await ctx.db.patch(existing._id, {
          bot,
          date: today,
          equity,
          dayPnl,
          tradeCount: trades.length,
          winCount: wins,
          lossCount: losses,
        });
      } else {
        await ctx.db.insert("dailySnapshots", {
          bot,
          date: today,
          equity,
          dayPnl,
          tradeCount: trades.length,
          winCount: wins,
          lossCount: losses,
        });
      }

      totalPnl += dayPnl;
      totalTrades += trades.length;
      totalWins += wins;
      totalLosses += losses;
    }

    // Upsert aggregate
    const allAggs = await ctx.db.query("dailyAggregate").collect();
    const prevAggs = allAggs
      .filter((a) => a.date < today)
      .sort((a, b) => b.date.localeCompare(a.date));
    const prevTotalEquity = prevAggs[0]?.totalEquity ?? 300000;

    const existingAgg = await ctx.db
      .query("dailyAggregate")
      .withIndex("by_date", (q) => q.eq("date", today))
      .first();
    const aggData = {
      date: today,
      totalEquity: prevTotalEquity + totalPnl,
      totalPnl,
      totalTrades,
      totalWins,
      totalLosses,
    };
    if (existingAgg) {
      await ctx.db.patch(existingAgg._id, aggData);
    } else {
      await ctx.db.insert("dailyAggregate", aggData);
    }
  },
});
