import { v } from "convex/values";
import { query, mutation } from "./_generated/server";

export const list = query({
  args: {
    bot: v.optional(v.string()),
    strategy: v.optional(v.string()),
    symbol: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 100;

    let q;
    if (args.bot && args.bot !== "all") {
      q = ctx.db
        .query("trades")
        .withIndex("by_bot", (i) => i.eq("bot", args.bot!));
    } else {
      q = ctx.db.query("trades");
    }

    const all = await q.order("desc").collect();

    let filtered = all;
    if (args.strategy && args.strategy !== "all") {
      filtered = filtered.filter((t) => t.strategy === args.strategy);
    }
    if (args.symbol) {
      filtered = filtered.filter((t) =>
        t.symbol.toLowerCase().includes(args.symbol!.toLowerCase())
      );
    }
    if (args.startDate) {
      filtered = filtered.filter((t) => t.date >= args.startDate!);
    }
    if (args.endDate) {
      filtered = filtered.filter((t) => t.date <= args.endDate!);
    }

    return filtered.slice(0, limit);
  },
});

export const getByDate = query({
  args: { date: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("trades")
      .withIndex("by_date", (q) => q.eq("date", args.date))
      .collect();
  },
});

export const getRecent = query({
  args: {
    bot: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 10;
    if (args.bot && args.bot !== "all") {
      const trades = await ctx.db
        .query("trades")
        .withIndex("by_bot", (q) => q.eq("bot", args.bot!))
        .order("desc")
        .collect();
      return trades.slice(0, limit);
    }
    const trades = await ctx.db.query("trades").order("desc").take(limit);
    return trades;
  },
});

export const upsertBatch = mutation({
  args: {
    trades: v.array(
      v.object({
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
    ),
  },
  handler: async (ctx, args) => {
    let inserted = 0;
    for (const trade of args.trades) {
      const existing = await ctx.db
        .query("trades")
        .withIndex("by_tradeKey", (q) => q.eq("tradeKey", trade.tradeKey))
        .first();
      if (!existing) {
        await ctx.db.insert("trades", trade);
        inserted++;
      }
    }
    return { inserted };
  },
});
