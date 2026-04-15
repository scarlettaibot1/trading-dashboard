import { v } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";

// ── Queries ──

/** List suggestions with filters (bot, status, type). Default: pending first. */
export const list = query({
  args: {
    bot: v.optional(v.string()),
    status: v.optional(v.string()),
    type: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = args.limit ?? 50;

    let suggestions;
    if (args.bot && args.bot !== "all" && args.status && args.status !== "all") {
      suggestions = await ctx.db
        .query("botSuggestions")
        .withIndex("by_bot_status", (q) =>
          q.eq("bot", args.bot!).eq("status", args.status!)
        )
        .collect();
    } else if (args.status && args.status !== "all") {
      suggestions = await ctx.db
        .query("botSuggestions")
        .withIndex("by_status", (q) => q.eq("status", args.status!))
        .collect();
    } else if (args.bot && args.bot !== "all") {
      suggestions = await ctx.db
        .query("botSuggestions")
        .withIndex("by_bot", (q) => q.eq("bot", args.bot!))
        .collect();
    } else {
      suggestions = await ctx.db.query("botSuggestions").collect();
    }

    if (args.type && args.type !== "all") {
      suggestions = suggestions.filter((s) => s.type === args.type);
    }

    // Sort: pending first, then by createdAt descending
    const statusOrder: Record<string, number> = {
      pending: 0,
      approved: 1,
      rejected: 2,
      expired: 3,
    };
    suggestions.sort((a, b) => {
      const statusDiff =
        (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9);
      if (statusDiff !== 0) return statusDiff;
      return b.createdAt.localeCompare(a.createdAt);
    });

    return suggestions.slice(0, limit);
  },
});

/** Count pending suggestions (for nav badge). */
export const pendingCount = query({
  args: {},
  handler: async (ctx) => {
    const pending = await ctx.db
      .query("botSuggestions")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();
    return pending.length;
  },
});

/** Get a single suggestion by ID. */
export const get = query({
  args: { id: v.id("botSuggestions") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.id);
  },
});

// ── Mutations ──

/** Submit a new suggestion (called by bot scripts). */
export const submit = mutation({
  args: {
    bot: v.string(),
    strategy: v.optional(v.string()),
    type: v.string(),
    title: v.string(),
    description: v.string(),
    evidence: v.string(),
    currentValue: v.optional(v.string()),
    proposedValue: v.optional(v.string()),
    configPath: v.optional(v.string()),
    priority: v.string(),
    expiresAt: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const id = await ctx.db.insert("botSuggestions", {
      ...args,
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    return { id };
  },
});

/** Approve a pending suggestion. Records who approved and when. */
export const approve = mutation({
  args: {
    id: v.id("botSuggestions"),
    reviewNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const suggestion = await ctx.db.get(args.id);
    if (!suggestion) throw new Error("Suggestion not found");
    if (suggestion.status !== "pending") {
      throw new Error(`Cannot approve — current status is "${suggestion.status}"`);
    }
    await ctx.db.patch(args.id, {
      status: "approved",
      reviewedAt: new Date().toISOString(),
      reviewNote: args.reviewNote ?? undefined,
    });
    return { status: "approved" };
  },
});

/** Reject a pending suggestion. */
export const reject = mutation({
  args: {
    id: v.id("botSuggestions"),
    reviewNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const suggestion = await ctx.db.get(args.id);
    if (!suggestion) throw new Error("Suggestion not found");
    if (suggestion.status !== "pending") {
      throw new Error(`Cannot reject — current status is "${suggestion.status}"`);
    }
    await ctx.db.patch(args.id, {
      status: "rejected",
      reviewedAt: new Date().toISOString(),
      reviewNote: args.reviewNote ?? undefined,
    });
    return { status: "rejected" };
  },
});

/** Batch expire old pending suggestions past their expiresAt date. Called by cron. */
export const expireStale = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = new Date().toISOString();
    const pending = await ctx.db
      .query("botSuggestions")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();

    let expired = 0;
    for (const s of pending) {
      if (s.expiresAt && s.expiresAt < now) {
        await ctx.db.patch(s._id, {
          status: "expired",
          reviewedAt: now,
          reviewNote: "Auto-expired (past expiry date)",
        });
        expired++;
      }
    }
    return { expired };
  },
});
