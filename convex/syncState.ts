import { v } from "convex/values";
import { query, mutation } from "./_generated/server";

export const getStatus = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("syncState").collect();
  },
});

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
