"use client";

import { useState, useMemo } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import {
  formatCurrencyPrecise,
  formatPnl,
  formatTime,
  formatShortDate,
} from "@/lib/format";
import { BOT_LABELS, BOT_COLORS, BOTS, STRATEGIES } from "@/lib/constants";
import { Download, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { DateRangePicker } from "@/components/layout/date-range-picker";
import { useDateRange } from "@/lib/hooks/useDateRange";
import { ErrorBoundary } from "@/components/error-boundary";

const PAGE_SIZE = 50;

export default function TradesPage() {
  const [bot, setBot] = useState<string>("all");
  const [strategy, setStrategy] = useState<string>("all");
  const [symbol, setSymbol] = useState("");
  const [page, setPage] = useState(0);
  const { startDate, endDate, preset, setPreset, dateRange, setCustomRange } =
    useDateRange();

  const trades = useQuery(api.trades.list, {
    bot: bot === "all" ? undefined : bot,
    strategy: strategy === "all" ? undefined : strategy,
    symbol: symbol.trim() || undefined,
    startDate,
    endDate,
    limit: 500,
  });

  const paginatedTrades = useMemo(() => {
    if (!trades) return [];
    const start = page * PAGE_SIZE;
    return trades.slice(start, start + PAGE_SIZE);
  }, [trades, page]);

  const totalPages = trades ? Math.ceil(trades.length / PAGE_SIZE) : 0;

  function exportCSV() {
    if (!trades || trades.length === 0) return;
    const headers = [
      "Date",
      "Time",
      "Bot",
      "Strategy",
      "Symbol",
      "Action",
      "Qty",
      "Price",
      "P&L",
      "Reason",
    ];
    const rows = trades.map((t) => [
      t.date,
      t.timestamp,
      t.bot,
      t.strategy,
      t.symbol,
      t.action,
      t.qty,
      t.price,
      t.pnl ?? "",
      `"${t.reason.replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `trades_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <ErrorBoundary>
    <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
      <PageHeader
        title="Trade History"
        actions={
          <Button variant="outline" size="sm" onClick={exportCSV}>
            <Download data-icon="inline-start" className="size-3.5" />
            Export CSV
          </Button>
        }
        filters={
          <DateRangePicker
            preset={preset}
            dateRange={dateRange}
            onPresetChange={(p) => {
              setPreset(p);
              setPage(0);
            }}
            onCustomRangeChange={(r) => {
              setCustomRange(r);
              setPage(0);
            }}
          />
        }
      />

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
          value={strategy}
          onValueChange={(v) => {
            if (v !== null) {
              setStrategy(v);
              setPage(0);
            }
          }}
        >
          <SelectTrigger>
            <SelectValue placeholder="Strategy" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Strategies</SelectItem>
            {STRATEGIES.map((s) => (
              <SelectItem key={s} value={s}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            placeholder="Search symbol..."
            value={symbol}
            onChange={(e) => {
              setSymbol(e.target.value);
              setPage(0);
            }}
            className="bg-secondary/50 border border-border rounded-md pl-8 pr-3 py-2 text-sm text-foreground placeholder:text-muted-foreground w-36 focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
      </div>

      {/* Table */}
      <Card>
        <CardContent className="pt-0">
          {!trades ? (
            <Skeleton className="h-[400px] w-full" />
          ) : trades.length === 0 ? (
            <div className="flex items-center justify-center h-[400px] text-muted-foreground text-sm">
              No trades found.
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
                      <TableHead>Strategy</TableHead>
                      <TableHead>Symbol</TableHead>
                      <TableHead>Action</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                      <TableHead className="text-right">P&L</TableHead>
                      <TableHead className="max-w-[200px]">Reason</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {paginatedTrades.map((trade) => (
                      <TableRow key={trade._id}>
                        <TableCell className="text-muted-foreground text-xs">
                          {formatShortDate(trade.date)}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {formatTime(trade.timestamp)}
                        </TableCell>
                        <TableCell>
                          <span
                            className="text-xs font-medium"
                            style={{ color: BOT_COLORS[trade.bot] }}
                          >
                            {BOT_LABELS[trade.bot] ?? trade.bot}
                          </span>
                        </TableCell>
                        <TableCell className="text-xs">
                          {trade.strategy}
                        </TableCell>
                        <TableCell className="font-medium">
                          {trade.symbol}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              trade.action === "BUY" ? "default" : "destructive"
                            }
                            className="text-[10px]"
                          >
                            {trade.action}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {trade.qty}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {formatCurrencyPrecise(trade.price)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {trade.pnl !== undefined ? (
                            <span
                              className={
                                trade.pnl >= 0
                                  ? "text-green-400"
                                  : "text-red-400"
                              }
                            >
                              {formatPnl(trade.pnl)}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground">
                          {trade.reason}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile card layout */}
              <div className="md:hidden space-y-2 pt-2">
                {paginatedTrades.map((trade) => (
                  <div
                    key={trade._id}
                    className="rounded-lg border border-border p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{trade.symbol}</span>
                        <Badge
                          variant={
                            trade.action === "BUY" ? "default" : "destructive"
                          }
                          className="text-[10px]"
                        >
                          {trade.action}
                        </Badge>
                      </div>
                      {trade.pnl !== undefined ? (
                        <span
                          className={`font-mono text-sm font-medium ${trade.pnl >= 0 ? "text-green-400" : "text-red-400"}`}
                        >
                          {formatPnl(trade.pnl)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground text-sm">
                          —
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span
                        style={{ color: BOT_COLORS[trade.bot] }}
                        className="font-medium"
                      >
                        {BOT_LABELS[trade.bot] ?? trade.bot}
                      </span>
                      <span>{trade.strategy}</span>
                      <span>{formatShortDate(trade.date)}</span>
                      <span>{formatTime(trade.timestamp)}</span>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {trade.qty} @ {formatCurrencyPrecise(trade.price)}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {trade.reason}
                    </div>
                  </div>
                ))}
              </div>

              {/* Pagination */}
              <div className="flex items-center justify-between pt-4">
                <p className="text-xs text-muted-foreground">
                  Showing {page * PAGE_SIZE + 1}-
                  {Math.min((page + 1) * PAGE_SIZE, trades.length)} of{" "}
                  {trades.length} trades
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
