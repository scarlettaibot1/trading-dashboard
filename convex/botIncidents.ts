import { v } from "convex/values";
import { query, mutation } from "./_generated/server";

export const list = query({
  args: {
    bot: v.optional(v.string()),
    category: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 100;

    let incidents;
    if (args.bot && args.bot !== "all" && args.category && args.category !== "all") {
      incidents = await ctx.db
        .query("botIncidents")
        .withIndex("by_bot_category", (q) =>
          q.eq("bot", args.bot!).eq("category", args.category!)
        )
        .collect();
    } else if (args.bot && args.bot !== "all") {
      incidents = await ctx.db
        .query("botIncidents")
        .withIndex("by_bot", (q) => q.eq("bot", args.bot!))
        .collect();
    } else if (args.category && args.category !== "all") {
      incidents = await ctx.db
        .query("botIncidents")
        .withIndex("by_category", (q) => q.eq("category", args.category!))
        .collect();
    } else {
      incidents = await ctx.db.query("botIncidents").collect();
    }

    if (args.startDate) {
      incidents = incidents.filter((i) => i.date >= args.startDate!);
    }
    if (args.endDate) {
      incidents = incidents.filter((i) => i.date <= args.endDate!);
    }

    // Sort descending by date then timestamp
    incidents.sort((a, b) => {
      const dateCompare = b.date.localeCompare(a.date);
      if (dateCompare !== 0) return dateCompare;
      return b.timestamp.localeCompare(a.timestamp);
    });

    return incidents.slice(0, limit);
  },
});

// Summary: count incidents by category for a given bot and date range
export const getSummary = query({
  args: {
    bot: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    let incidents;
    if (args.bot && args.bot !== "all") {
      incidents = await ctx.db
        .query("botIncidents")
        .withIndex("by_bot", (q) => q.eq("bot", args.bot!))
        .collect();
    } else {
      incidents = await ctx.db.query("botIncidents").collect();
    }

    if (args.startDate) {
      incidents = incidents.filter((i) => i.date >= args.startDate!);
    }
    if (args.endDate) {
      incidents = incidents.filter((i) => i.date <= args.endDate!);
    }

    // Group by category
    const byCategory = new Map<string, number>();
    const byBot = new Map<string, number>();
    const byDate = new Map<string, number>();

    for (const inc of incidents) {
      byCategory.set(inc.category, (byCategory.get(inc.category) ?? 0) + 1);
      byBot.set(inc.bot, (byBot.get(inc.bot) ?? 0) + 1);
      byDate.set(inc.date, (byDate.get(inc.date) ?? 0) + 1);
    }

    return {
      total: incidents.length,
      byCategory: Object.fromEntries(byCategory),
      byBot: Object.fromEntries(byBot),
      byDate: Object.fromEntries(byDate),
    };
  },
});

export const upsertBatch = mutation({
  args: {
    incidents: v.array(
      v.object({
        bot: v.string(),
        date: v.string(),
        category: v.string(),
        timestamp: v.string(),
        detail: v.string(),
        symbol: v.optional(v.string()),
        syncedAt: v.string(),
      })
    ),
  },
  handler: async (ctx, args) => {
    // For incidents we deduplicate by bot+date+timestamp+category
    let inserted = 0;
    let skipped = 0;
    for (const incident of args.incidents) {
      // Check if already exists by looking for same bot+date and matching timestamp+category
      const existing = await ctx.db
        .query("botIncidents")
        .withIndex("by_bot_date", (q) =>
          q.eq("bot", incident.bot).eq("date", incident.date)
        )
        .collect();

      const isDuplicate = existing.some(
        (e) =>
          e.timestamp === incident.timestamp &&
          e.category === incident.category &&
          e.detail === incident.detail
      );

      if (!isDuplicate) {
        await ctx.db.insert("botIncidents", incident);
        inserted++;
      } else {
        skipped++;
      }
    }
    return { inserted, skipped };
  },
});

// Insert batch without dedup (use after clearForDate for re-ingestion/backfill)
export const insertBatch = mutation({
  args: {
    incidents: v.array(
      v.object({
        bot: v.string(),
        date: v.string(),
        category: v.string(),
        timestamp: v.string(),
        detail: v.string(),
        symbol: v.optional(v.string()),
        syncedAt: v.string(),
      })
    ),
  },
  handler: async (ctx, args) => {
    for (const incident of args.incidents) {
      await ctx.db.insert("botIncidents", incident);
    }
    return { inserted: args.incidents.length };
  },
});

// Clear all incidents for a specific bot+date (useful for re-ingestion)
export const clearForDate = mutation({
  args: {
    bot: v.string(),
    date: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("botIncidents")
      .withIndex("by_bot_date", (q) =>
        q.eq("bot", args.bot).eq("date", args.date)
      )
      .collect();
    for (const inc of existing) {
      await ctx.db.delete(inc._id);
    }
    return { deleted: existing.length };
  },
});
