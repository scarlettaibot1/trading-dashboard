"use client";

import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";

interface IncidentTrendChartProps {
  byDate: Record<string, number>;
  byCategory: Record<string, number>;
}

export function IncidentTrendChart({
  byDate,
  byCategory,
}: IncidentTrendChartProps) {
  const chartData = useMemo(() => {
    return Object.entries(byDate)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, count]) => ({
        date,
        count,
      }));
  }, [byDate]);

  if (chartData.length === 0) {
    return null;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Incident Trend</CardTitle>
      </CardHeader>
      <CardContent>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={chartData}>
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
              axisLine={false}
              tickLine={false}
              width={40}
              allowDecimals={false}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "hsl(270 10% 12%)",
                border: "1px solid hsl(270 10% 18%)",
                borderRadius: "8px",
                fontSize: "12px",
              }}
              labelStyle={{ color: "hsl(270 5% 90%)" }}
              formatter={(value) => [String(value), "Incidents"]}
            />
            <Bar
              dataKey="count"
              fill="#ef4444"
              opacity={0.7}
              radius={[3, 3, 0, 0]}
            />
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}
