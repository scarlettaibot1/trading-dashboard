import { v } from "convex/values";
import { query } from "./_generated/server";

export const getStrategyStats = query({
  args: {
    bot: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    let trades;
    if (args.bot && args.bot !== "all") {
      trades = await ctx.db
        .query("trades")
        .withIndex("by_bot", (q) => q.eq("bot", args.bot!))
        .collect();
    } else {
      trades = await ctx.db.query("trades").collect();
    }

    if (args.startDate) {
      trades = trades.filter((t) => t.date >= args.startDate!);
    }
    if (args.endDate) {
      trades = trades.filter((t) => t.date <= args.endDate!);
    }

    // Group sells by strategy
    const strategyMap = new Map<
      string,
      {
        strategy: string;
        bot: string;
        totalTrades: number;
        wins: number[];
        losses: number[];
      }
    >();

    const sells = trades.filter(
      (t) => t.action === "SELL" && t.pnl !== undefined && t.pnl !== null
    );

    for (const trade of sells) {
      const key = trade.strategy;
      if (!strategyMap.has(key)) {
        strategyMap.set(key, {
          strategy: trade.strategy,
          bot: trade.bot,
          totalTrades: 0,
          wins: [],
          losses: [],
        });
      }
      const entry = strategyMap.get(key)!;
      entry.totalTrades++;
      if (trade.pnl! > 0) {
        entry.wins.push(trade.pnl!);
      } else {
        entry.losses.push(Math.abs(trade.pnl!));
      }
    }

    return Array.from(strategyMap.values()).map((s) => {
      const winCount = s.wins.length;
      const lossCount = s.losses.length;
      const totalPnl =
        s.wins.reduce((a, b) => a + b, 0) -
        s.losses.reduce((a, b) => a + b, 0);
      const avgWin =
        winCount > 0 ? s.wins.reduce((a, b) => a + b, 0) / winCount : 0;
      const avgLoss =
        lossCount > 0 ? s.losses.reduce((a, b) => a + b, 0) / lossCount : 0;
      const grossProfit = s.wins.reduce((a, b) => a + b, 0);
      const grossLoss = s.losses.reduce((a, b) => a + b, 0);

      return {
        strategy: s.strategy,
        bot: s.bot,
        totalTrades: s.totalTrades,
        winCount,
        lossCount,
        winRate: s.totalTrades > 0 ? (winCount / s.totalTrades) * 100 : 0,
        avgWin,
        avgLoss,
        profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0,
        totalPnl,
      };
    });
  },
});

export const getKeyMetrics = query({
  args: {
    bot: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Get snapshots
    let snapshots;
    if (args.bot && args.bot !== "all") {
      snapshots = await ctx.db
        .query("dailySnapshots")
        .withIndex("by_bot_date", (q) => q.eq("bot", args.bot!))
        .collect();
      if (args.startDate) {
        snapshots = snapshots.filter((s) => s.date >= args.startDate!);
      }
      if (args.endDate) {
        snapshots = snapshots.filter((s) => s.date <= args.endDate!);
      }
    } else {
      // Use aggregates for combined view
      let aggs = await ctx.db.query("dailyAggregate").collect();
      if (args.startDate) {
        aggs = aggs.filter((a) => a.date >= args.startDate!);
      }
      if (args.endDate) {
        aggs = aggs.filter((a) => a.date <= args.endDate!);
      }
      const sorted = aggs.sort((a, b) => a.date.localeCompare(b.date));

      if (sorted.length === 0) {
        return {
          totalEquity: args.bot && args.bot !== "all" ? 100000 : 300000,
          totalPnl: 0,
          bestDay: null,
          worstDay: null,
          maxDrawdown: 0,
          maxDrawdownDollar: 0,
          currentStreak: { type: "win" as const, days: 0 },
          sharpeRatio: null,
          totalTrades: 0,
          overallWinRate: 0,
        };
      }

      const latestEquity = sorted[sorted.length - 1].totalEquity;
      const totalPnl = sorted.reduce((sum, s) => sum + s.totalPnl, 0);

      let bestDay = sorted[0];
      let worstDay = sorted[0];
      for (const s of sorted) {
        if (s.totalPnl > bestDay.totalPnl) bestDay = s;
        if (s.totalPnl < worstDay.totalPnl) worstDay = s;
      }

      // Max drawdown
      let peak = 300000;
      let maxDD = 0;
      let maxDDDollar = 0;
      for (const s of sorted) {
        if (s.totalEquity > peak) peak = s.totalEquity;
        const dd = (s.totalEquity - peak) / peak;
        if (dd < maxDD) {
          maxDD = dd;
          maxDDDollar = s.totalEquity - peak;
        }
      }

      // Streak
      let streakType: "win" | "loss" = "win";
      let streakDays = 0;
      for (let i = sorted.length - 1; i >= 0; i--) {
        const isWin = sorted[i].totalPnl > 0;
        if (i === sorted.length - 1) {
          streakType = isWin ? "win" : "loss";
          streakDays = 1;
        } else if ((isWin && streakType === "win") || (!isWin && streakType === "loss")) {
          streakDays++;
        } else {
          break;
        }
      }

      // Sharpe ratio
      const dailyReturns = sorted.map(
        (s) => s.totalPnl / (s.totalEquity - s.totalPnl || 300000)
      );
      const meanReturn =
        dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
      const stdDev = Math.sqrt(
        dailyReturns.reduce((sum, r) => sum + (r - meanReturn) ** 2, 0) /
          dailyReturns.length
      );
      const sharpe =
        stdDev > 0 && dailyReturns.length > 1
          ? (meanReturn / stdDev) * Math.sqrt(252)
          : null;

      // Trades stats — win rate uses sells only (wins + losses) as denominator
      // to match strategy-level calculation in getStrategyStats
      const totalTrades = sorted.reduce((sum, s) => sum + s.totalTrades, 0);
      const totalWins = sorted.reduce((sum, s) => sum + s.totalWins, 0);
      const totalLosses = sorted.reduce((sum, s) => sum + s.totalLosses, 0);
      const totalSells = totalWins + totalLosses;

      return {
        totalEquity: latestEquity,
        totalPnl,
        bestDay: { date: bestDay.date, pnl: bestDay.totalPnl },
        worstDay: { date: worstDay.date, pnl: worstDay.totalPnl },
        maxDrawdown: maxDD * 100,
        maxDrawdownDollar: maxDDDollar,
        currentStreak: { type: streakType, days: streakDays },
        sharpeRatio: sharpe,
        totalTrades,
        overallWinRate: totalSells > 0 ? (totalWins / totalSells) * 100 : 0,
      };
    }

    // Single bot view
    const sorted = snapshots!.sort((a, b) => a.date.localeCompare(b.date));

    if (sorted.length === 0) {
      return {
        totalEquity: 100000,
        totalPnl: 0,
        bestDay: null,
        worstDay: null,
        maxDrawdown: 0,
        maxDrawdownDollar: 0,
        currentStreak: { type: "win" as const, days: 0 },
        sharpeRatio: null,
        totalTrades: 0,
        overallWinRate: 0,
      };
    }

    const latestEquity = sorted[sorted.length - 1].equity;
    const totalPnl = sorted.reduce((sum, s) => sum + s.dayPnl, 0);

    let bestDay = sorted[0];
    let worstDay = sorted[0];
    for (const s of sorted) {
      if (s.dayPnl > bestDay.dayPnl) bestDay = s;
      if (s.dayPnl < worstDay.dayPnl) worstDay = s;
    }

    let peak = 100000;
    let maxDD = 0;
    let maxDDDollar = 0;
    for (const s of sorted) {
      if (s.equity > peak) peak = s.equity;
      const dd = (s.equity - peak) / peak;
      if (dd < maxDD) {
        maxDD = dd;
        maxDDDollar = s.equity - peak;
      }
    }

    let streakType: "win" | "loss" = "win";
    let streakDays = 0;
    for (let i = sorted.length - 1; i >= 0; i--) {
      const isWin = sorted[i].dayPnl > 0;
      if (i === sorted.length - 1) {
        streakType = isWin ? "win" : "loss";
        streakDays = 1;
      } else if ((isWin && streakType === "win") || (!isWin && streakType === "loss")) {
        streakDays++;
      } else {
        break;
      }
    }

    const dailyReturns = sorted.map(
      (s) => s.dayPnl / (s.equity - s.dayPnl || 100000)
    );
    const meanReturn =
      dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
    const stdDev = Math.sqrt(
      dailyReturns.reduce((sum, r) => sum + (r - meanReturn) ** 2, 0) /
        dailyReturns.length
    );
    const sharpe =
      stdDev > 0 && dailyReturns.length > 1
        ? (meanReturn / stdDev) * Math.sqrt(252)
        : null;

    // Win rate uses sells only (wins + losses) as denominator
    // to match strategy-level calculation in getStrategyStats
    const totalTrades = sorted.reduce((sum, s) => sum + s.tradeCount, 0);
    const totalWins = sorted.reduce((sum, s) => sum + s.winCount, 0);
    const totalLosses = sorted.reduce((sum, s) => sum + s.lossCount, 0);
    const totalSells = totalWins + totalLosses;

    return {
      totalEquity: latestEquity,
      totalPnl,
      bestDay: { date: bestDay.date, pnl: bestDay.dayPnl },
      worstDay: { date: worstDay.date, pnl: worstDay.dayPnl },
      maxDrawdown: maxDD * 100,
      maxDrawdownDollar: maxDDDollar,
      currentStreak: { type: streakType, days: streakDays },
      sharpeRatio: sharpe,
      totalTrades,
      overallWinRate: totalSells > 0 ? (totalWins / totalSells) * 100 : 0,
    };
  },
});
