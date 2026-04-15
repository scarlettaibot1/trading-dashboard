export const BOTS = ["scalping", "swing", "intraday"] as const;
export type Bot = (typeof BOTS)[number];

export const STRATEGIES = [
  "MomentumScalp",
  "IntradayMR",
  "MeanReversion",
  "LevSwing",
  "ORB",
  "VWAPBounce",
  "MaxLossBackstop",
] as const;
export type Strategy = (typeof STRATEGIES)[number];

export const BOT_COLORS: Record<string, string> = {
  scalping: "#f59e0b",
  swing: "#3b82f6",
  intraday: "#8b5cf6",
  combined: "#6366f1", // Darker indigo for better contrast with white text
};

export const STRATEGY_COLORS: Record<string, string> = {
  MomentumScalp: "#f59e0b",
  IntradayMR: "#fbbf24",
  MeanReversion: "#3b82f6",
  LevSwing: "#60a5fa",
  ORB: "#8b5cf6",
  VWAPBounce: "#a78bfa",
  MaxLossBackstop: "#ef4444",
};

export const BOT_LABELS: Record<string, string> = {
  scalping: "Scalping",
  swing: "Swing",
  intraday: "Intraday",
};

export const STARTING_EQUITY = 100_000;

/**
 * Strategy classification for the Strategies tab.
 * - "active"  = real trading strategy currently in use
 * - "dormant" = real trading strategy that is paused / not currently running
 * - "system"  = system action / maintenance (not a real strategy)
 *
 * Map key = strategy name as it appears in trade data.
 * If a strategy is not in this map, it defaults to "active".
 */
export type StrategyCategory = "active" | "dormant" | "system";

export interface StrategyMeta {
  category: StrategyCategory;
  bot: string;          // which bot this strategy belongs to
  label?: string;       // optional display name override
}

export const STRATEGY_META: Record<string, StrategyMeta> = {
  MomentumScalp:   { category: "active",  bot: "scalping" },
  IntradayMR:      { category: "active",  bot: "scalping" },
  MeanReversion:   { category: "active",  bot: "swing" },
  LevSwing:        { category: "active",  bot: "swing" },
  ORB:             { category: "active",  bot: "intraday" },
  VWAPBounce:      { category: "active",  bot: "intraday" },
  MaxLossBackstop: { category: "system",  bot: "scalping", label: "Max Loss Backstop" },
  Reconciliation:  { category: "system",  bot: "scalping", label: "Reconciliation" },
};

export const CATEGORY_LABELS: Record<StrategyCategory, string> = {
  active: "Active Strategies",
  dormant: "Dormant Strategies",
  system: "System Actions",
};

export const CATEGORY_DESCRIPTIONS: Record<StrategyCategory, string> = {
  active: "Real trading strategies currently running",
  dormant: "Paused strategies — not currently executing trades",
  system: "Maintenance and risk management actions",
};
