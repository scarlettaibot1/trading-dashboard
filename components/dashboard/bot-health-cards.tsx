"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { BOT_LABELS, BOT_COLORS, BOTS } from "@/lib/constants";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  TrendingUp,
  TrendingDown,
} from "lucide-react";
import Link from "next/link";

export function BotHealthCards({ bot }: { bot?: string }) {
  const journals = useQuery(api.botJournals.list, {
    bot: bot || undefined,
    limit: 7,
  });
  const incidentSummary = useQuery(api.botIncidents.getSummary, {
    bot: bot || undefined,
  });

  if (!journals || !incidentSummary) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Bot Health</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-[100px] w-full" />
        </CardContent>
      </Card>
    );
  }

  // Calculate health signals from recent journals
  const recentJournals = journals.slice(0, 7);
  const totalRecentTrades = recentJournals.reduce(
    (sum, j) => sum + j.tradeCount,
    0
  );
  const totalRecentIncidents = recentJournals.reduce(
    (sum, j) => sum + j.incidentCount,
    0
  );
  const avgDailyTrades =
    recentJournals.length > 0
      ? Math.round(totalRecentTrades / recentJournals.length)
      : 0;

  // Recent P&L trend
  const recentPnls = recentJournals
    .filter((j) => j.estimatedPnl !== undefined)
    .map((j) => j.estimatedPnl!);
  const totalRecentPnl = recentPnls.reduce((sum, p) => sum + p, 0);
  const pnlTrend = totalRecentPnl >= 0 ? "positive" : "negative";

  // Top incident categories
  const topCategories = Object.entries(incidentSummary.byCategory)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 3);

  // Active bots
  const activeBots = bot
    ? [bot]
    : BOTS.filter((b) =>
        recentJournals.some((j) => j.bot === b)
      );

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-1.5">
          <Activity className="size-4 text-primary" />
          Bot Health
        </CardTitle>
        <div className="flex gap-2">
          <Link
            href="/journal"
            className="text-xs text-primary hover:underline"
          >
            Journal
          </Link>
          <Link
            href="/incidents"
            className="text-xs text-primary hover:underline"
          >
            Incidents
          </Link>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Recent activity */}
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground font-medium">
              Last 7 Days
            </p>
            <div className="flex items-center gap-2">
              <BookOpen className="size-3.5 text-muted-foreground" />
              <span className="text-sm">
                {recentJournals.length} journals
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">
                ~{avgDailyTrades} trades/day
              </span>
            </div>
            {recentPnls.length > 0 && (
              <div className="flex items-center gap-1.5">
                {pnlTrend === "positive" ? (
                  <TrendingUp className="size-3.5 text-green-400" />
                ) : (
                  <TrendingDown className="size-3.5 text-red-400" />
                )}
                <span
                  className={`text-sm font-medium ${
                    pnlTrend === "positive"
                      ? "text-green-400"
                      : "text-red-400"
                  }`}
                >
                  {totalRecentPnl >= 0 ? "+" : ""}$
                  {Math.abs(totalRecentPnl).toLocaleString()}
                </span>
                <span className="text-xs text-muted-foreground">est. P&L</span>
              </div>
            )}
          </div>

          {/* Incident summary */}
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground font-medium">
              Incidents
            </p>
            <div className="flex items-center gap-2">
              <AlertTriangle className="size-3.5 text-red-400" />
              <span className="text-sm">
                {incidentSummary.total.toLocaleString()} total
              </span>
            </div>
            {totalRecentIncidents > 0 && (
              <p className="text-xs text-muted-foreground">
                {totalRecentIncidents} in last 7 days
              </p>
            )}
            <div className="flex flex-wrap gap-1">
              {topCategories.map(([cat, count]) => (
                <Badge key={cat} variant="secondary" className="text-[10px]">
                  {cat.split("_").join(" ")}: {count}
                </Badge>
              ))}
            </div>
          </div>

          {/* Active bots */}
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground font-medium">
              Active Bots
            </p>
            <div className="flex flex-wrap gap-1.5">
              {activeBots.map((b) => (
                <div
                  key={b}
                  className="flex items-center gap-1.5 text-xs"
                >
                  <div
                    className="size-2 rounded-full"
                    style={{ backgroundColor: BOT_COLORS[b] }}
                  />
                  <span style={{ color: BOT_COLORS[b] }}>
                    {BOT_LABELS[b] ?? b}
                  </span>
                </div>
              ))}
            </div>
            {recentJournals.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Latest:{" "}
                {recentJournals[0].date} ({recentJournals[0].dayOfWeek})
              </p>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
