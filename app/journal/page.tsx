"use client";

import { useState, useMemo } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { BotFilter } from "@/components/dashboard/bot-filter";
import { BOT_LABELS, BOT_COLORS } from "@/lib/constants";
import { formatCurrency } from "@/lib/format";
import {
  BookOpen,
  ArrowUpRight,
  ArrowDownRight,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { DateRangePicker } from "@/components/layout/date-range-picker";
import { useDateRange } from "@/lib/hooks/useDateRange";
import { ErrorBoundary } from "@/components/error-boundary";

export default function JournalPage() {
  const [bot, setBot] = useState("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { startDate, endDate, preset, setPreset, dateRange, setCustomRange } =
    useDateRange();

  const journals = useQuery(api.botJournals.list, {
    bot: bot === "all" ? undefined : bot,
    startDate,
    endDate,
    limit: 60,
  });

  // Group journals by date for multi-bot view
  const groupedByDate = useMemo(() => {
    if (!journals) return [];
    const map = new Map<
      string,
      { date: string; dayOfWeek: string; entries: typeof journals }
    >();
    for (const j of journals) {
      if (!map.has(j.date)) {
        map.set(j.date, { date: j.date, dayOfWeek: j.dayOfWeek, entries: [] });
      }
      map.get(j.date)!.entries.push(j);
    }
    return Array.from(map.values()).sort((a, b) =>
      b.date.localeCompare(a.date)
    );
  }, [journals]);

  return (
    <ErrorBoundary>
    <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
      <PageHeader
        title="Bot Journal"
        icon={<BookOpen className="size-5 text-primary" />}
        filters={
          <>
            <BotFilter value={bot} onChange={setBot} />
            <DateRangePicker
              preset={preset}
              dateRange={dateRange}
              onPresetChange={setPreset}
              onCustomRangeChange={setCustomRange}
            />
          </>
        }
      />

      {!journals ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-[120px] w-full rounded-xl" />
          ))}
        </div>
      ) : journals.length === 0 ? (
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-center h-[200px] text-muted-foreground text-sm">
              No journal entries found for this period.
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {groupedByDate.map((group) => (
            <div key={group.date} className="space-y-2">
              {/* Date header */}
              <div className="flex items-center gap-2 pt-2">
                <h3 className="text-sm font-medium text-muted-foreground">
                  {group.dayOfWeek}, {group.date}
                </h3>
                <div className="flex-1 h-px bg-border" />
              </div>

              {/* Journal cards per bot */}
              {group.entries.map((journal) => {
                const isExpanded = expandedId === journal._id;
                const pnl = journal.estimatedPnl ?? 0;
                const isPositive = pnl >= 0;

                return (
                  <Card key={journal._id}>
                    <CardContent className="pt-0">
                      {/* Summary row */}
                      <button
                        onClick={() =>
                          setExpandedId(isExpanded ? null : journal._id)
                        }
                        className="w-full text-left"
                      >
                        <div className="flex items-center justify-between gap-3 py-1">
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className="text-xs font-semibold px-2 py-0.5 rounded"
                              style={{
                                backgroundColor:
                                  BOT_COLORS[journal.bot] + "20",
                                color: BOT_COLORS[journal.bot],
                              }}
                            >
                              {BOT_LABELS[journal.bot] ?? journal.bot}
                            </span>
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <span>{journal.tradeCount} trades</span>
                              <span>·</span>
                              <span>
                                {journal.buyCount} buys / {journal.sellCount}{" "}
                                sells
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            {journal.estimatedPnl !== undefined && (
                              <span
                                className={`text-sm font-semibold flex items-center gap-0.5 ${
                                  isPositive
                                    ? "text-green-400"
                                    : "text-red-400"
                                }`}
                              >
                                {isPositive ? (
                                  <ArrowUpRight className="size-3.5" />
                                ) : (
                                  <ArrowDownRight className="size-3.5" />
                                )}
                                {formatCurrency(Math.abs(pnl))}
                              </span>
                            )}
                            {journal.incidentCount > 0 && (
                              <Badge
                                variant="destructive"
                                className="text-[10px]"
                              >
                                <AlertTriangle className="size-3 mr-0.5" />
                                {journal.incidentCount}
                              </Badge>
                            )}
                            {isExpanded ? (
                              <ChevronUp className="size-4 text-muted-foreground" />
                            ) : (
                              <ChevronDown className="size-4 text-muted-foreground" />
                            )}
                          </div>
                        </div>

                        {/* Symbols & strategies */}
                        <div className="flex flex-wrap gap-1 pb-1">
                          {journal.symbols.slice(0, 8).map((sym) => (
                            <Badge
                              key={sym}
                              variant="secondary"
                              className="text-[10px]"
                            >
                              {sym}
                            </Badge>
                          ))}
                          {journal.symbols.length > 8 && (
                            <span className="text-[10px] text-muted-foreground">
                              +{journal.symbols.length - 8} more
                            </span>
                          )}
                        </div>
                      </button>

                      {/* Expanded markdown */}
                      {isExpanded && (
                        <div className="border-t border-border pt-3 mt-2">
                          <pre className="text-xs text-muted-foreground whitespace-pre-wrap font-mono leading-relaxed max-h-[500px] overflow-y-auto">
                            {journal.rawMarkdown}
                          </pre>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
    </ErrorBoundary>
  );
}
