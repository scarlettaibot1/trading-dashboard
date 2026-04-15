"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency } from "@/lib/format";
import { BOT_COLORS, BOT_LABELS } from "@/lib/constants";
import { useMemo } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";

interface EquityCurveProps {
  bot?: string;
  startDate?: string;
  endDate?: string;
}

export function EquityCurve({ bot, startDate, endDate }: EquityCurveProps) {
  const snapshots = useQuery(api.snapshots.getEquityCurve, {
    bot: bot || undefined,
    startDate,
    endDate,
  });

  const isSingleBot = !!bot;

  const chartData: Record<string, unknown>[] = useMemo(() => {
    if (!snapshots || snapshots.length === 0) return [];

    if (isSingleBot) {
      // Single bot view — just equity per date
      return snapshots
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((s) => ({ date: s.date, equity: s.equity }));
    }

    // Combined view — group by date, show all lines
    const byDate = new Map<
      string,
      { date: string; scalping?: number; swing?: number; intraday?: number; combined: number }
    >();

    for (const s of snapshots) {
      if (!byDate.has(s.date)) {
        byDate.set(s.date, { date: s.date, combined: 0 });
      }
      const entry = byDate.get(s.date)!;
      (entry as Record<string, unknown>)[s.bot] = s.equity;
    }

    for (const entry of byDate.values()) {
      entry.combined =
        (entry.scalping ?? 0) + (entry.swing ?? 0) + (entry.intraday ?? 0);
    }

    return Array.from(byDate.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    );
  }, [snapshots, isSingleBot]);

  if (!snapshots) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Equity Curve</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-[250px] w-full" />
        </CardContent>
      </Card>
    );
  }

  if (chartData.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Equity Curve</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-center h-[250px] text-muted-foreground text-sm">
            No data yet. Run the sync script to import trades.
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Equity Curve</CardTitle>
      </CardHeader>
      <CardContent>
        <ResponsiveContainer width="100%" height={250}>
          <LineChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(270 10% 15%)" />
            <XAxis
              dataKey="date"
              tick={{ fill: "hsl(270 10% 45%)", fontSize: 11 }}
              tickFormatter={(v: string) => v.slice(5)}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: "hsl(270 10% 45%)", fontSize: 11 }}
              tickFormatter={(v: number) => `$${(v / 1000).toFixed(0)}k`}
              axisLine={false}
              tickLine={false}
              width={55}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "hsl(270 10% 12%)",
                border: "1px solid hsl(270 10% 18%)",
                borderRadius: "8px",
                fontSize: "12px",
              }}
              labelStyle={{ color: "hsl(270 5% 90%)" }}
              formatter={(value, name) => [
                formatCurrency(Number(value)),
                isSingleBot
                  ? BOT_LABELS[bot!] ?? bot
                  : BOT_LABELS[String(name)] ?? "Combined",
              ]}
            />
            {isSingleBot ? (
              <Line
                type="monotone"
                dataKey="equity"
                stroke={BOT_COLORS[bot!] ?? BOT_COLORS.combined}
                strokeWidth={2}
                dot={false}
                name={bot}
              />
            ) : (
              <>
                <Line
                  type="monotone"
                  dataKey="combined"
                  stroke={BOT_COLORS.combined}
                  strokeWidth={2}
                  dot={false}
                  name="combined"
                />
                <Line
                  type="monotone"
                  dataKey="scalping"
                  stroke={BOT_COLORS.scalping}
                  strokeWidth={1.5}
                  dot={false}
                  strokeDasharray="4 2"
                  name="scalping"
                />
                <Line
                  type="monotone"
                  dataKey="swing"
                  stroke={BOT_COLORS.swing}
                  strokeWidth={1.5}
                  dot={false}
                  strokeDasharray="4 2"
                  name="swing"
                />
                <Line
                  type="monotone"
                  dataKey="intraday"
                  stroke={BOT_COLORS.intraday}
                  strokeWidth={1.5}
                  dot={false}
                  strokeDasharray="4 2"
                  name="intraday"
                />
              </>
            )}
          </LineChart>
        </ResponsiveContainer>
        {!isSingleBot && (
          <div className="flex justify-center gap-4 mt-2">
            {[
              { key: "combined", label: "Combined" },
              { key: "scalping", label: "Scalping" },
              { key: "swing", label: "Swing" },
              { key: "intraday", label: "Intraday" },
            ].map((item) => (
              <div key={item.key} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <div
                  className="size-2 rounded-full"
                  style={{ backgroundColor: BOT_COLORS[item.key] }}
                />
                {item.label}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
