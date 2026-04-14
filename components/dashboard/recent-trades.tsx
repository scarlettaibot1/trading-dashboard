"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { formatCurrencyPrecise, formatPnl, formatTime } from "@/lib/format";
import { BOT_LABELS, BOT_COLORS } from "@/lib/constants";
import Link from "next/link";

export function RecentTrades({ bot }: { bot?: string }) {
  const trades = useQuery(api.trades.getRecent, {
    bot: bot || undefined,
    limit: 10,
  });

  if (!trades) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Recent Trades</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-[200px] w-full" />
        </CardContent>
      </Card>
    );
  }

  if (trades.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Recent Trades</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-center h-[200px] text-muted-foreground text-sm">
            No trades yet. Run the sync script to import data.
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Recent Trades</CardTitle>
        <Link
          href="/trades"
          className="text-xs text-primary hover:underline"
        >
          View all
        </Link>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>Bot</TableHead>
              <TableHead>Symbol</TableHead>
              <TableHead>Action</TableHead>
              <TableHead className="text-right">Price</TableHead>
              <TableHead className="text-right">P&L</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {trades.map((trade) => (
              <TableRow key={trade._id}>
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
                <TableCell className="font-medium">{trade.symbol}</TableCell>
                <TableCell>
                  <Badge
                    variant={trade.action === "BUY" ? "default" : "destructive"}
                    className="text-[10px]"
                  >
                    {trade.action}
                  </Badge>
                </TableCell>
                <TableCell className="text-right font-mono text-xs">
                  {formatCurrencyPrecise(trade.price)}
                </TableCell>
                <TableCell className="text-right font-mono text-xs">
                  {trade.pnl !== undefined ? (
                    <span
                      className={
                        trade.pnl >= 0 ? "text-green-400" : "text-red-400"
                      }
                    >
                      {formatPnl(trade.pnl)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
