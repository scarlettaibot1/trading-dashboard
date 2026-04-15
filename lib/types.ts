// lib/types.ts
// Centralized TypeScript types for the trading dashboard.
// Re-exports from constants + named aliases for Convex-returned shapes.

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

// Date range for filter
export interface DateRange {
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
}

export type DateRangePreset = "7d" | "30d" | "90d" | "ytd" | "all";
