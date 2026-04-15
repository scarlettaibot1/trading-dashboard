"use client";

import { useState, useMemo } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { IncidentTrendChart } from "@/components/dashboard/incident-trend-chart";
import { BOT_LABELS, BOT_COLORS, BOTS } from "@/lib/constants";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ShieldAlert,
} from "lucide-react";
import { ErrorBoundary } from "@/components/error-boundary";

const CATEGORY_LABELS: Record<string, string> = {
  error: "Error",
  orphaned_position: "Orphaned Position",
  phantom_state: "Phantom State",
  margin_warning: "Margin Warning",
  order_timeout: "Order Timeout",
  crash: "Crash",
  traceback: "Traceback",
  max_loss_backstop: "Max Loss Backstop",
};

const CATEGORY_COLORS: Record<string, string> = {
  error: "#ef4444",
  orphaned_position: "#f59e0b",
  phantom_state: "#8b5cf6",
  margin_warning: "#f97316",
  order_timeout: "#3b82f6",
  crash: "#dc2626",
  traceback: "#a855f7",
  max_loss_backstop: "#ec4899",
};

function getCategoryLabel(cat: string): string {
  return (
    CATEGORY_LABELS[cat] ??
    cat
      .split("_")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ")
  );
}

function getCategoryColor(cat: string): string {
  return CATEGORY_COLORS[cat] ?? "#6b7280";
}

const PAGE_SIZE = 50;

export default function IncidentsPage() {
  const [bot, setBot] = useState<string>("all");
  const [category, setCategory] = useState<string>("all");
  const [page, setPage] = useState(0);

  const summary = useQuery(api.botIncidents.getSummary, {
    bot: bot === "all" ? undefined : bot,
  });

  const incidents = useQuery(api.botIncidents.list, {
    bot: bot === "all" ? undefined : bot,
    category: category === "all" ? undefined : category,
    limit: 500,
  });

  const categories = useMemo(() => {
    if (!summary) return [];
    return Object.entries(summary.byCategory)
      .sort(([, a], [, b]) => b - a)
      .map(([cat]) => cat);
  }, [summary]);

  const paginatedIncidents = useMemo(() => {
    if (!incidents) return [];
    const start = page * PAGE_SIZE;
    return incidents.slice(start, start + PAGE_SIZE);
  }, [incidents, page]);

  const totalPages = incidents ? Math.ceil(incidents.length / PAGE_SIZE) : 0;

  return (
    <ErrorBoundary>
    <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
      <div className="flex items-center gap-2">
        <ShieldAlert className="size-5 text-destructive" />
        <h2 className="text-lg font-semibold">Incidents</h2>
      </div>

      {/* Summary cards */}
      {!summary ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[80px] rounded-xl" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card size="sm">
              <CardContent className="pt-0">
                <p className="text-xs text-muted-foreground">
                  Total Incidents
                </p>
                <p className="text-2xl font-semibold text-foreground mt-1">
                  {summary.total.toLocaleString()}
                </p>
              </CardContent>
            </Card>
            {Object.entries(summary.byCategory)
              .sort(([, a], [, b]) => b - a)
              .slice(0, 3)
              .map(([cat, count]) => (
                <Card key={cat} size="sm">
                  <CardContent className="pt-0">
                    <div className="flex items-center gap-1.5">
                      <div
                        className="size-2 rounded-full"
                        style={{ backgroundColor: getCategoryColor(cat) }}
                      />
                      <p className="text-xs text-muted-foreground">
                        {getCategoryLabel(cat)}
                      </p>
                    </div>
                    <p className="text-2xl font-semibold text-foreground mt-1">
                      {count.toLocaleString()}
                    </p>
                  </CardContent>
                </Card>
              ))}
          </div>

          {/* Trend chart */}
          <IncidentTrendChart
            byDate={summary.byDate}
            byCategory={summary.byCategory}
          />
        </>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <Select
          value={bot}
          onValueChange={(v) => {
            if (v !== null) {
              setBot(v);
              setPage(0);
            }
          }}
        >
          <SelectTrigger>
            <SelectValue placeholder="Bot" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Bots</SelectItem>
            {BOTS.map((b) => (
              <SelectItem key={b} value={b}>
                {BOT_LABELS[b] ?? b}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={category}
          onValueChange={(v) => {
            if (v !== null) {
              setCategory(v);
              setPage(0);
            }
          }}
        >
          <SelectTrigger>
            <SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            {categories.map((cat) => (
              <SelectItem key={cat} value={cat}>
                {getCategoryLabel(cat)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Incident table */}
      <Card>
        <CardContent className="pt-0">
          {!incidents ? (
            <Skeleton className="h-[400px] w-full" />
          ) : incidents.length === 0 ? (
            <div className="flex items-center justify-center h-[400px] text-muted-foreground text-sm">
              No incidents found.
            </div>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Time</TableHead>
                      <TableHead>Bot</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Symbol</TableHead>
                      <TableHead className="max-w-[400px]">Detail</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {paginatedIncidents.map((inc) => (
                      <TableRow key={inc._id}>
                        <TableCell className="text-muted-foreground text-xs">
                          {inc.date}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs font-mono">
                          {inc.timestamp.split(" ").pop()?.slice(0, 8) ??
                            inc.timestamp}
                        </TableCell>
                        <TableCell>
                          <span
                            className="text-xs font-medium"
                            style={{ color: BOT_COLORS[inc.bot] }}
                          >
                            {BOT_LABELS[inc.bot] ?? inc.bot}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="secondary"
                            className="text-[10px]"
                            style={{
                              backgroundColor:
                                getCategoryColor(inc.category) + "20",
                              color: getCategoryColor(inc.category),
                            }}
                          >
                            {getCategoryLabel(inc.category)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs font-medium">
                          {inc.symbol ?? "—"}
                        </TableCell>
                        <TableCell className="max-w-[400px] truncate text-xs text-muted-foreground">
                          {inc.detail}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile card layout */}
              <div className="md:hidden space-y-2 pt-2">
                {paginatedIncidents.map((inc) => (
                  <div
                    key={inc._id}
                    className="rounded-lg border border-border p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className="text-xs font-medium"
                          style={{ color: BOT_COLORS[inc.bot] }}
                        >
                          {BOT_LABELS[inc.bot] ?? inc.bot}
                        </span>
                        <Badge
                          variant="secondary"
                          className="text-[10px]"
                          style={{
                            backgroundColor:
                              getCategoryColor(inc.category) + "20",
                            color: getCategoryColor(inc.category),
                          }}
                        >
                          {getCategoryLabel(inc.category)}
                        </Badge>
                      </div>
                      {inc.symbol && (
                        <span className="text-xs font-medium">{inc.symbol}</span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {inc.date}{" "}
                      {inc.timestamp.split(" ").pop()?.slice(0, 8) ?? ""}
                    </div>
                    <div className="text-xs text-muted-foreground line-clamp-2">
                      {inc.detail}
                    </div>
                  </div>
                ))}
              </div>

              {/* Pagination */}
              <div className="flex items-center justify-between pt-4">
                <p className="text-xs text-muted-foreground">
                  Showing {page * PAGE_SIZE + 1}-
                  {Math.min((page + 1) * PAGE_SIZE, incidents.length)} of{" "}
                  {incidents.length} incidents
                </p>
                <div className="flex gap-1">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    disabled={page === 0}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    <ChevronLeft className="size-3.5" />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    disabled={page >= totalPages - 1}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    <ChevronRight className="size-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
    </ErrorBoundary>
  );
}
