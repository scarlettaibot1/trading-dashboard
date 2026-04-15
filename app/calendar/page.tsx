"use client";

import { useState, useMemo } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatPnl } from "@/lib/format";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ErrorBoundary } from "@/components/error-boundary";

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}

function getFirstDayOfWeek(year: number, month: number) {
  // 0 = Sunday, adjust to Monday-start
  const day = new Date(year, month, 1).getDay();
  return day === 0 ? 6 : day - 1;
}

function getPnlColor(pnl: number): string {
  if (pnl > 300) return "bg-green-500";
  if (pnl > 0) return "bg-green-500/40";
  if (pnl === 0) return "bg-muted";
  if (pnl > -300) return "bg-red-500/40";
  return "bg-red-500";
}

function getPnlTextColor(pnl: number): string {
  if (pnl > 0) return "text-green-400";
  if (pnl < 0) return "text-red-400";
  return "text-muted-foreground";
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export default function CalendarPage() {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const dailyPnl = useQuery(api.snapshots.getDailyPnl, {});
  const selectedTrades = useQuery(
    api.trades.getByDate,
    selectedDate ? { date: selectedDate } : "skip"
  );

  const pnlMap = useMemo(() => {
    if (!dailyPnl) return new Map<string, { pnl: number; trades: number }>();
    const map = new Map<string, { pnl: number; trades: number }>();
    for (const day of dailyPnl) {
      map.set(day.date, { pnl: day.totalPnl, trades: day.totalTrades });
    }
    return map;
  }, [dailyPnl]);

  const daysInMonth = getDaysInMonth(year, month);
  const firstDay = getFirstDayOfWeek(year, month);

  const monthStats = useMemo(() => {
    let totalPnl = 0;
    let greenDays = 0;
    let redDays = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const entry = pnlMap.get(dateStr);
      if (entry) {
        totalPnl += entry.pnl;
        if (entry.pnl > 0) greenDays++;
        else if (entry.pnl < 0) redDays++;
      }
    }
    return { totalPnl, greenDays, redDays };
  }, [pnlMap, year, month, daysInMonth]);

  function prevMonth() {
    if (month === 0) {
      setYear((y) => y - 1);
      setMonth(11);
    } else {
      setMonth((m) => m - 1);
    }
    setSelectedDate(null);
  }

  function nextMonth() {
    if (month === 11) {
      setYear((y) => y + 1);
      setMonth(0);
    } else {
      setMonth((m) => m + 1);
    }
    setSelectedDate(null);
  }

  if (!dailyPnl) {
    return (
      <ErrorBoundary>
      <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
        <h2 className="text-lg font-semibold">P&L Calendar</h2>
        <Skeleton className="h-[500px] w-full" />
      </div>
      </ErrorBoundary>
    );
  }

  const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  return (
    <ErrorBoundary>
    <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
      <h2 className="text-lg font-semibold">P&L Calendar</h2>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between w-full">
            <Button variant="ghost" size="icon-sm" onClick={prevMonth}>
              <ChevronLeft className="size-4" />
            </Button>
            <CardTitle>
              {MONTH_NAMES[month]} {year}
            </CardTitle>
            <Button variant="ghost" size="icon-sm" onClick={nextMonth}>
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {/* Weekday headers */}
          <div className="grid grid-cols-7 gap-1 mb-1">
            {weekdays.map((day) => (
              <div
                key={day}
                className="text-center text-[10px] text-muted-foreground font-medium py-1"
              >
                {day}
              </div>
            ))}
          </div>

          {/* Calendar grid */}
          <div className="grid grid-cols-7 gap-1">
            {/* Empty cells for offset */}
            {Array.from({ length: firstDay }).map((_, i) => (
              <div key={`empty-${i}`} className="aspect-square" />
            ))}

            {/* Day cells */}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const day = i + 1;
              const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
              const entry = pnlMap.get(dateStr);
              const isSelected = selectedDate === dateStr;
              const dayOfWeek = (firstDay + i) % 7;
              const isWeekend = dayOfWeek >= 5;

              return (
                <button
                  key={day}
                  onClick={() =>
                    setSelectedDate(isSelected ? null : dateStr)
                  }
                  className={`aspect-square rounded-md flex flex-col items-center justify-center gap-0.5 text-xs transition-all ${
                    isSelected
                      ? "ring-2 ring-primary"
                      : ""
                  } ${
                    entry
                      ? getPnlColor(entry.pnl)
                      : isWeekend
                        ? "bg-muted/30"
                        : "bg-muted/50"
                  }`}
                >
                  <span
                    className={`text-[10px] ${entry ? "text-foreground" : "text-muted-foreground"}`}
                  >
                    {day}
                  </span>
                  {entry && (
                    <span
                      className={`text-[9px] font-mono font-medium ${getPnlTextColor(entry.pnl)}`}
                    >
                      {entry.pnl >= 0 ? "+" : ""}
                      {Math.abs(entry.pnl) >= 1000
                        ? `$${(entry.pnl / 1000).toFixed(1)}k`
                        : `$${Math.round(entry.pnl)}`}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Monthly summary */}
          <div className="flex items-center justify-center gap-4 mt-4 pt-4 border-t border-border text-xs text-muted-foreground">
            <span>
              Monthly:{" "}
              <span className={getPnlTextColor(monthStats.totalPnl)}>
                {formatPnl(monthStats.totalPnl)}
              </span>
            </span>
            <span>
              <span className="text-green-400">{monthStats.greenDays}</span>{" "}
              green days
            </span>
            <span>
              <span className="text-red-400">{monthStats.redDays}</span> red
              days
            </span>
          </div>

          {/* Legend */}
          <div className="flex items-center justify-center gap-3 mt-3 text-[10px] text-muted-foreground">
            <div className="flex items-center gap-1">
              <div className="size-3 rounded bg-green-500" />
              <span>$300+</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="size-3 rounded bg-green-500/40" />
              <span>+$1-$300</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="size-3 rounded bg-red-500/40" />
              <span>-$1-$300</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="size-3 rounded bg-red-500" />
              <span>$300+</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Selected day trades */}
      {selectedDate && (
        <Card>
          <CardHeader>
            <CardTitle>Trades on {selectedDate}</CardTitle>
          </CardHeader>
          <CardContent>
            {!selectedTrades ? (
              <Skeleton className="h-[100px] w-full" />
            ) : selectedTrades.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No trades on this day.
              </p>
            ) : (
              <div className="space-y-2">
                {selectedTrades.map((trade) => (
                  <div
                    key={trade._id}
                    className="flex items-center justify-between rounded-lg border border-border p-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{trade.symbol}</span>
                      <span
                        className={
                          trade.action === "BUY"
                            ? "text-blue-400"
                            : "text-orange-400"
                        }
                      >
                        {trade.action}
                      </span>
                      <span className="text-muted-foreground">
                        {trade.qty} @ {formatCurrency(trade.price)}
                      </span>
                    </div>
                    {trade.pnl !== undefined && (
                      <span
                        className={`font-mono font-medium ${trade.pnl >= 0 ? "text-green-400" : "text-red-400"}`}
                      >
                        {formatPnl(trade.pnl)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
    </ErrorBoundary>
  );
}
