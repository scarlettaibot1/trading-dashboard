"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency, formatPnl, formatPercent } from "@/lib/format";
import {
  DollarSign,
  TrendingUp,
  TrendingDown,
  Target,
  Trophy,
  Skull,
  Flame,
  BarChart3,
} from "lucide-react";

interface MetricsCardsProps {
  bot?: string;
  startDate?: string;
  endDate?: string;
}

export function MetricsCards({ bot, startDate, endDate }: MetricsCardsProps) {
  const metrics = useQuery(api.stats.getKeyMetrics, {
    bot: bot || undefined,
    startDate,
    endDate,
  });

  if (!metrics) {
    return (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {Array.from({ length: 8 }).map((_, i) => (
          <Card key={i}>
            <CardContent className="pt-0">
              <Skeleton className="h-4 w-20 mb-2" />
              <Skeleton className="h-7 w-28" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  const cards = [
    {
      label: "Total Equity",
      value: formatCurrency(metrics.totalEquity),
      icon: DollarSign,
      color: "text-blue-400",
    },
    {
      label: "Total P&L",
      value: formatPnl(metrics.totalPnl),
      icon: metrics.totalPnl >= 0 ? TrendingUp : TrendingDown,
      color: metrics.totalPnl >= 0 ? "text-green-400" : "text-red-400",
    },
    {
      label: "Max Drawdown",
      value: formatPercent(metrics.maxDrawdown),
      icon: TrendingDown,
      color: "text-red-400",
    },
    {
      label: "Win Rate",
      value: `${metrics.overallWinRate.toFixed(1)}%`,
      icon: Target,
      color: metrics.overallWinRate >= 50 ? "text-green-400" : "text-red-400",
    },
    {
      label: "Best Day",
      value: metrics.bestDay ? formatPnl(metrics.bestDay.pnl) : "—",
      icon: Trophy,
      color: "text-green-400",
    },
    {
      label: "Worst Day",
      value: metrics.worstDay ? formatPnl(metrics.worstDay.pnl) : "—",
      icon: Skull,
      color: "text-red-400",
    },
    {
      label: "Streak",
      value: metrics.currentStreak.days > 0
        ? `${metrics.currentStreak.days} ${metrics.currentStreak.type === "win" ? "green" : "red"}`
        : "—",
      icon: Flame,
      color:
        metrics.currentStreak.type === "win"
          ? "text-green-400"
          : "text-red-400",
    },
    {
      label: "Sharpe Ratio",
      value:
        metrics.sharpeRatio !== null
          ? metrics.sharpeRatio.toFixed(2)
          : "—",
      icon: BarChart3,
      color: "text-blue-400",
    },
  ];

  const periodLabel = startDate && endDate
    ? `${startDate} - ${endDate}`
    : startDate
      ? `From ${startDate}`
      : endDate
        ? `Through ${endDate}`
        : null;

  return (
    <div className="space-y-1">
      {periodLabel && (
        <p className="text-[10px] text-muted-foreground">Showing: {periodLabel}</p>
      )}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {cards.map((card) => (
          <Card key={card.label} size="sm">
            <CardContent className="pt-0">
              <div className="flex items-center justify-between">
                <p className="text-xs text-muted-foreground">{card.label}</p>
                <card.icon className={`size-3.5 ${card.color}`} />
              </div>
              <p className={`text-lg font-semibold mt-1 ${card.color}`}>
                {card.value}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
