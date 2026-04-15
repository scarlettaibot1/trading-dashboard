"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCurrency, formatPnl } from "@/lib/format";
import {
  BOT_LABELS,
  BOT_COLORS,
  STRATEGY_COLORS,
  STRATEGY_META,
  CATEGORY_LABELS,
  CATEGORY_DESCRIPTIONS,
  type StrategyCategory,
} from "@/lib/constants";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Cell,
  ReferenceLine,
} from "recharts";
import { useMemo } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { DateRangePicker } from "@/components/layout/date-range-picker";
import { useDateRange } from "@/lib/hooks/useDateRange";
import { ErrorBoundary } from "@/components/error-boundary";

interface StrategyStatRow {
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

function getCategory(strategy: string): StrategyCategory {
  return STRATEGY_META[strategy]?.category ?? "active";
}

function getDisplayName(strategy: string): string {
  return STRATEGY_META[strategy]?.label ?? strategy;
}

function getBotForStrategy(strategy: string, dataBot: string): string {
  return STRATEGY_META[strategy]?.bot ?? dataBot;
}

const CATEGORY_ORDER: StrategyCategory[] = ["active", "dormant", "system"];

const CATEGORY_BADGE_STYLES: Record<StrategyCategory, string> = {
  active: "bg-green-500/15 text-green-400 border-green-500/30",
  dormant: "bg-yellow-500/15 text-yellow-400 border-yellow-500/30",
  system: "bg-zinc-500/15 text-zinc-400 border-zinc-500/30",
};

export default function StrategiesPage() {
  const { startDate, endDate, preset, setPreset, dateRange, setCustomRange } =
    useDateRange();

  const stats = useQuery(api.stats.getStrategyStats, {
    startDate,
    endDate,
  });

  const { grouped, activeStrategies } = useMemo(() => {
    if (!stats)
      return {
        grouped: new Map<StrategyCategory, StrategyStatRow[]>(),
        activeStrategies: [] as StrategyStatRow[],
      };

    const map = new Map<StrategyCategory, StrategyStatRow[]>();

    for (const s of stats) {
      const cat = getCategory(s.strategy);
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(s);
    }

    // Sort each group by totalPnl descending
    for (const entries of map.values()) {
      entries.sort((a, b) => b.totalPnl - a.totalPnl);
    }

    const active = (map.get("active") ?? []).sort(
      (a, b) => b.totalPnl - a.totalPnl
    );

    return { grouped: map, activeStrategies: active };
  }, [stats]);

  if (!stats) {
    return (
      <ErrorBoundary>
      <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
        <PageHeader
          title="Strategy Performance"
          filters={
            <DateRangePicker
              preset={preset}
              dateRange={dateRange}
              onPresetChange={setPreset}
              onCustomRangeChange={setCustomRange}
            />
          }
        />
        <Skeleton className="h-[400px] w-full" />
      </div>
      </ErrorBoundary>
    );
  }

  if (stats.length === 0) {
    return (
      <ErrorBoundary>
      <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
        <PageHeader
          title="Strategy Performance"
          filters={
            <DateRangePicker
              preset={preset}
              dateRange={dateRange}
              onPresetChange={setPreset}
              onCustomRangeChange={setCustomRange}
            />
          }
        />
        <Card>
          <CardContent>
            <div className="flex items-center justify-center h-[300px] text-muted-foreground text-sm">
              No strategy data yet. Import trades to see performance.
            </div>
          </CardContent>
        </Card>
      </div>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
    <div className="p-4 md:p-6 space-y-6 max-w-7xl mx-auto">
      <PageHeader
        title="Strategy Performance"
        filters={
          <DateRangePicker
            preset={preset}
            dateRange={dateRange}
            onPresetChange={setPreset}
            onCustomRangeChange={setCustomRange}
          />
        }
      />

      {/* Grouped strategy tables */}
      {CATEGORY_ORDER.map((category) => {
        const entries = grouped.get(category);
        if (!entries || entries.length === 0) return null;

        return (
          <Card key={category}>
            <CardHeader>
              <div className="flex items-center gap-3">
                <CardTitle>{CATEGORY_LABELS[category]}</CardTitle>
                <Badge
                  variant="outline"
                  className={`text-[10px] ${CATEGORY_BADGE_STYLES[category]}`}
                >
                  {entries.length}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {CATEGORY_DESCRIPTIONS[category]}
              </p>
            </CardHeader>
            <CardContent>
              {/* Desktop table */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Strategy</TableHead>
                      <TableHead>Bot</TableHead>
                      <TableHead className="text-right">Trades</TableHead>
                      <TableHead className="text-right">Win %</TableHead>
                      <TableHead className="text-right">Avg Win</TableHead>
                      <TableHead className="text-right">Avg Loss</TableHead>
                      <TableHead className="text-right">
                        Profit Factor
                      </TableHead>
                      <TableHead className="text-right">Total P&L</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {entries.map((s) => (
                      <TableRow
                        key={s.strategy}
                        className={
                          category === "system" ? "opacity-60" : undefined
                        }
                      >
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <div
                              className="size-2 rounded-full"
                              style={{
                                backgroundColor:
                                  STRATEGY_COLORS[s.strategy] ??
                                  (category === "system"
                                    ? "#64748b"
                                    : "#94a3b8"),
                              }}
                            />
                            <span className="font-medium">
                              {getDisplayName(s.strategy)}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <span
                            className="text-xs font-medium"
                            style={{
                              color:
                                BOT_COLORS[
                                  getBotForStrategy(s.strategy, s.bot)
                                ],
                            }}
                          >
                            {BOT_LABELS[
                              getBotForStrategy(s.strategy, s.bot)
                            ] ?? s.bot}
                          </span>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {s.totalTrades}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          <span
                            className={
                              s.winRate >= 50
                                ? "text-green-400"
                                : "text-red-400"
                            }
                          >
                            {s.winRate.toFixed(1)}%
                          </span>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-green-400">
                          {formatCurrency(s.avgWin)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-red-400">
                          {formatCurrency(s.avgLoss)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {s.profitFactor === Infinity
                            ? "Inf"
                            : s.profitFactor.toFixed(2)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          <span
                            className={
                              s.totalPnl >= 0
                                ? "text-green-400"
                                : "text-red-400"
                            }
                          >
                            {formatPnl(s.totalPnl)}
                          </span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile cards */}
              <div className="md:hidden space-y-2">
                {entries.map((s) => (
                  <div
                    key={s.strategy}
                    className={`rounded-lg border border-border p-3 space-y-2 ${
                      category === "system" ? "opacity-60" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div
                          className="size-2 rounded-full"
                          style={{
                            backgroundColor:
                              STRATEGY_COLORS[s.strategy] ?? "#64748b",
                          }}
                        />
                        <span className="font-medium text-sm">
                          {getDisplayName(s.strategy)}
                        </span>
                        <span
                          className="text-[10px] font-medium"
                          style={{
                            color:
                              BOT_COLORS[
                                getBotForStrategy(s.strategy, s.bot)
                              ],
                          }}
                        >
                          {BOT_LABELS[
                            getBotForStrategy(s.strategy, s.bot)
                          ] ?? s.bot}
                        </span>
                      </div>
                      <span
                        className={`font-mono text-sm font-medium ${s.totalPnl >= 0 ? "text-green-400" : "text-red-400"}`}
                      >
                        {formatPnl(s.totalPnl)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <p className="text-muted-foreground">Trades</p>
                        <p className="font-mono">{s.totalTrades}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Win Rate</p>
                        <p
                          className={`font-mono ${s.winRate >= 50 ? "text-green-400" : "text-red-400"}`}
                        >
                          {s.winRate.toFixed(1)}%
                        </p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">PF</p>
                        <p className="font-mono">
                          {s.profitFactor === Infinity
                            ? "Inf"
                            : s.profitFactor.toFixed(2)}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        );
      })}

      {/* Charts -- only for active strategies */}
      {activeStrategies.length > 0 && (
        <>
          {/* P&L Comparison Chart */}
          <Card>
            <CardHeader>
              <CardTitle>P&L by Strategy</CardTitle>
              <p className="text-xs text-muted-foreground">
                Active trading strategies only
              </p>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer
                width="100%"
                height={Math.max(200, activeStrategies.length * 40)}
              >
                <BarChart data={activeStrategies} layout="vertical">
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="hsl(270 10% 15%)"
                    horizontal={false}
                  />
                  <XAxis
                    type="number"
                    tick={{ fill: "hsl(270 10% 45%)", fontSize: 11 }}
                    tickFormatter={(v: number) => `$${v}`}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="strategy"
                    tick={{ fill: "hsl(270 10% 45%)", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={110}
                    tickFormatter={(v: string) => getDisplayName(v)}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "hsl(270 10% 12%)",
                      border: "1px solid hsl(270 10% 18%)",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                    labelStyle={{ color: "hsl(270 5% 90%)" }}
                    labelFormatter={(label) => getDisplayName(String(label))}
                    formatter={(value) => [
                      formatCurrency(Number(value)),
                      "P&L",
                    ]}
                  />
                  <ReferenceLine x={0} stroke="hsl(270 10% 25%)" />
                  <Bar dataKey="totalPnl" radius={[0, 3, 3, 0]}>
                    {activeStrategies.map((entry, index) => (
                      <Cell
                        key={index}
                        fill={
                          STRATEGY_COLORS[entry.strategy] ??
                          (entry.totalPnl >= 0 ? "#22c55e" : "#ef4444")
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Win Rate Comparison Chart */}
          <Card>
            <CardHeader>
              <CardTitle>Win Rate by Strategy</CardTitle>
              <p className="text-xs text-muted-foreground">
                Active trading strategies only
              </p>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer
                width="100%"
                height={Math.max(200, activeStrategies.length * 40)}
              >
                <BarChart data={activeStrategies} layout="vertical">
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="hsl(270 10% 15%)"
                    horizontal={false}
                  />
                  <XAxis
                    type="number"
                    tick={{ fill: "hsl(270 10% 45%)", fontSize: 11 }}
                    tickFormatter={(v: number) => `${v}%`}
                    domain={[0, 100]}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="strategy"
                    tick={{ fill: "hsl(270 10% 45%)", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={110}
                    tickFormatter={(v: string) => getDisplayName(v)}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "hsl(270 10% 12%)",
                      border: "1px solid hsl(270 10% 18%)",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                    labelStyle={{ color: "hsl(270 5% 90%)" }}
                    labelFormatter={(label) => getDisplayName(String(label))}
                    formatter={(value) => [
                      `${Number(value).toFixed(1)}%`,
                      "Win Rate",
                    ]}
                  />
                  <ReferenceLine
                    x={50}
                    stroke="hsl(270 10% 35%)"
                    strokeDasharray="4 4"
                    label={{
                      value: "50%",
                      fill: "hsl(270 10% 45%)",
                      fontSize: 10,
                    }}
                  />
                  <Bar dataKey="winRate" radius={[0, 3, 3, 0]}>
                    {activeStrategies.map((entry, index) => (
                      <Cell
                        key={index}
                        fill={entry.winRate >= 50 ? "#22c55e" : "#ef4444"}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </>
      )}
    </div>
    </ErrorBoundary>
  );
}
