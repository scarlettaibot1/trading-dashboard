import { v } from "convex/values";
import { query, mutation } from "./_generated/server";

export const list = query({
  args: {
    bot: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 30;

    let journals;
    if (args.bot && args.bot !== "all") {
      journals = await ctx.db
        .query("botJournals")
        .withIndex("by_bot", (q) => q.eq("bot", args.bot!))
        .collect();
    } else {
      journals = await ctx.db.query("botJournals").collect();
    }

    if (args.startDate) {
      journals = journals.filter((j) => j.date >= args.startDate!);
    }
    if (args.endDate) {
      journals = journals.filter((j) => j.date <= args.endDate!);
    }

    // Sort descending by date
    journals.sort((a, b) => b.date.localeCompare(a.date));
    return journals.slice(0, limit);
  },
});

export const getByBotDate = query({
  args: {
    bot: v.string(),
    date: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("botJournals")
      .withIndex("by_bot_date", (q) =>
        q.eq("bot", args.bot).eq("date", args.date)
      )
      .first();
  },
});

export const upsert = mutation({
  args: {
    bot: v.string(),
    date: v.string(),
    dayOfWeek: v.string(),
    tradeCount: v.number(),
    buyCount: v.number(),
    sellCount: v.number(),
    estimatedPnl: v.optional(v.number()),
    equity: v.optional(v.number()),
    symbols: v.array(v.string()),
    strategies: v.array(v.string()),
    incidentCount: v.number(),
    rawMarkdown: v.string(),
    syncedAt: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("botJournals")
      .withIndex("by_bot_date", (q) =>
        q.eq("bot", args.bot).eq("date", args.date)
      )
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, args);
      return { action: "updated" as const, id: existing._id };
    } else {
      const id = await ctx.db.insert("botJournals", args);
      return { action: "inserted" as const, id };
    }
  },
});

// Batch upsert for backfill efficiency
export const upsertBatch = mutation({
  args: {
    journals: v.array(
      v.object({
        bot: v.string(),
        date: v.string(),
        dayOfWeek: v.string(),
        tradeCount: v.number(),
        buyCount: v.number(),
        sellCount: v.number(),
        estimatedPnl: v.optional(v.number()),
        equity: v.optional(v.number()),
        symbols: v.array(v.string()),
        strategies: v.array(v.string()),
        incidentCount: v.number(),
        rawMarkdown: v.string(),
        syncedAt: v.string(),
      })
    ),
  },
  handler: async (ctx, args) => {
    let inserted = 0;
    let updated = 0;
    for (const journal of args.journals) {
      const existing = await ctx.db
        .query("botJournals")
        .withIndex("by_bot_date", (q) =>
          q.eq("bot", journal.bot).eq("date", journal.date)
        )
        .first();
      if (existing) {
        await ctx.db.patch(existing._id, journal);
        updated++;
      } else {
        await ctx.db.insert("botJournals", journal);
        inserted++;
      }
    }
    return { inserted, updated };
  },
});
