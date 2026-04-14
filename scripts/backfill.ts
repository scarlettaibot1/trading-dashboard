/**
 * Backfill script: reads all trade logs from all bots and pushes them to Convex.
 * Also generates daily snapshots and aggregates from the trade data.
 *
 * Usage: npx tsx scripts/backfill.ts
 */

import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import * as fs from "fs";
import * as path from "path";

const config = JSON.parse(
  fs.readFileSync(path.join(__dirname, "sync-config.json"), "utf-8")
);

const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL;
if (!CONVEX_URL) {
  console.error("Missing NEXT_PUBLIC_CONVEX_URL in environment");
  process.exit(1);
}

const client = new ConvexHttpClient(CONVEX_URL);
const STARTING_EQUITY = config.startingEquity || 100000;
const BATCH_SIZE = 25;

interface RawTrade {
  action: string;
  symbol: string;
  qty: number;
  price: number;
  reason: string;
  strategy?: string;
  fill_status?: string;
  fillStatus?: string;
  timestamp: string;
}

function getMarketDate(timestamp: string): string {
  // Timestamps from bots are in PT (America/Los_Angeles)
  // Market date is the calendar date in ET (America/New_York)
  // For simplicity: parse the local date from the timestamp
  // The bots log during market hours (6:30 AM - 1 PM PT = 9:30 AM - 4 PM ET)
  // So the PT date IS the market date for ET
  const dateStr = timestamp.split("T")[0];
  return dateStr;
}

function calculatePnl(
  trades: Array<{
    action: string;
    symbol: string;
    qty: number;
    price: number;
    timestamp: string;
    strategy: string;
    reason: string;
    bot: string;
  }>
): Map<number, number> {
  // Track open positions per symbol per bot to match buys with sells
  const positions: Map<
    string,
    Array<{ price: number; qty: number; idx: number }>
  > = new Map();
  const pnlMap = new Map<number, number>();

  for (let i = 0; i < trades.length; i++) {
    const trade = trades[i];
    const key = `${trade.bot}_${trade.symbol}`;
    const absQty = Math.abs(trade.qty);

    if (trade.action === "BUY") {
      if (!positions.has(key)) positions.set(key, []);
      positions.get(key)!.push({ price: trade.price, qty: absQty, idx: i });
    } else if (trade.action === "SELL") {
      const stack = positions.get(key);
      if (stack && stack.length > 0) {
        // FIFO matching
        let remainingQty = absQty;
        let totalPnl = 0;

        while (remainingQty > 0 && stack.length > 0) {
          const entry = stack[0];
          const matchQty = Math.min(remainingQty, entry.qty);
          totalPnl += (trade.price - entry.price) * matchQty;
          entry.qty -= matchQty;
          remainingQty -= matchQty;
          if (entry.qty <= 0) stack.shift();
        }

        pnlMap.set(i, Math.round(totalPnl * 100) / 100);
      }
      // If no matching buy found (e.g., closing a short from before our data),
      // we can't calculate P&L — leave it undefined
    }
  }

  return pnlMap;
}

async function main() {
  console.log("=== Trading Dashboard Backfill ===\n");

  const allTrades: Array<{
    action: string;
    symbol: string;
    qty: number;
    price: number;
    reason: string;
    strategy: string;
    fillStatus: string | undefined;
    timestamp: string;
    bot: string;
    date: string;
    tradeKey: string;
  }> = [];

  // Step 1: Read all trade logs
  for (const [botName, botConfig] of Object.entries(config.bots)) {
    const logDir = (botConfig as { logDir: string }).logDir;
    console.log(`Reading logs for ${botName} from ${logDir}`);

    if (!fs.existsSync(logDir)) {
      console.warn(`  WARNING: Log directory not found: ${logDir}`);
      continue;
    }

    const files = fs
      .readdirSync(logDir)
      .filter((f: string) => f.match(/^trades_\d{8}\.json$/))
      .sort();

    console.log(`  Found ${files.length} trade files`);

    for (const file of files) {
      const filePath = path.join(logDir, file);
      try {
        let content = fs.readFileSync(filePath, "utf-8").trim();
        // Handle concatenated JSON arrays (e.g., "][" between two arrays)
        if (content.includes("][")) {
          content = content.replace(/\]\s*\[/g, ",");
        }
        const raw = JSON.parse(content) as RawTrade[];
        for (const trade of raw) {
          if (!trade.timestamp) continue;
          // Skip trades with missing price or invalid qty
          if (trade.price === undefined || trade.price === null) continue;
          if (trade.qty === undefined || trade.qty === null || isNaN(trade.qty)) continue;

          const date = getMarketDate(trade.timestamp);
          const strategy = trade.strategy || "Unknown";
          const tradeKey = `${botName}_${trade.timestamp}_${trade.symbol}_${trade.action}`;

          allTrades.push({
            action: trade.action,
            symbol: trade.symbol,
            qty: Math.abs(trade.qty),
            price: trade.price,
            reason: trade.reason || "",
            strategy,
            fillStatus: trade.fill_status || trade.fillStatus,
            timestamp: trade.timestamp,
            bot: botName,
            date,
            tradeKey,
          });
        }
      } catch (err) {
        console.warn(`  ERROR parsing ${file}:`, err);
      }
    }
  }

  // Sort all trades chronologically
  allTrades.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  console.log(`\nTotal trades found: ${allTrades.length}`);

  // Step 2: Calculate P&L for sell trades
  console.log("Calculating P&L by matching buys to sells (FIFO)...");
  const pnlMap = calculatePnl(allTrades);
  console.log(`  Calculated P&L for ${pnlMap.size} sell trades`);

  // Step 3: Push trades to Convex in batches
  console.log("\nPushing trades to Convex...");
  let totalInserted = 0;
  for (let i = 0; i < allTrades.length; i += BATCH_SIZE) {
    const batch = allTrades.slice(i, i + BATCH_SIZE).map((t, batchIdx) => {
      const globalIdx = i + batchIdx;
      const pnl = pnlMap.get(globalIdx);
      return {
        ...t,
        pnl: pnl !== undefined ? pnl : undefined,
      };
    });

    try {
      const result = await client.mutation(api.trades.upsertBatch, {
        trades: batch,
      });
      totalInserted += result.inserted;
      process.stdout.write(
        `\r  Processed ${Math.min(i + BATCH_SIZE, allTrades.length)}/${allTrades.length} trades (${totalInserted} new)`
      );
    } catch (err) {
      console.error(`\n  ERROR inserting batch at index ${i}:`, err);
    }
  }
  console.log("");

  // Step 4: Generate daily snapshots
  console.log("\nGenerating daily snapshots...");

  // Group trades by bot and date
  const botDates = new Map<string, Map<string, typeof allTrades>>();
  for (let i = 0; i < allTrades.length; i++) {
    const t = allTrades[i];
    if (!botDates.has(t.bot)) botDates.set(t.bot, new Map());
    const dates = botDates.get(t.bot)!;
    if (!dates.has(t.date)) dates.set(t.date, []);
    dates.get(t.date)!.push({ ...t, _pnl: pnlMap.get(i) } as typeof allTrades[0] & { _pnl?: number });
  }

  // Process each bot
  const allDates = new Set<string>();
  const botEquities = new Map<string, number>();

  for (const [botName] of Object.entries(config.bots)) {
    const dates = botDates.get(botName);
    if (!dates) continue;

    let equity = STARTING_EQUITY;
    const sortedDates = Array.from(dates.keys()).sort();

    for (const date of sortedDates) {
      allDates.add(date);
      const dayTrades = dates.get(date)!;

      // Find sells with P&L for this day
      let dayPnl = 0;
      let wins = 0;
      let losses = 0;

      // We need the P&L from the pnlMap which is indexed globally
      for (let gi = 0; gi < allTrades.length; gi++) {
        const t = allTrades[gi];
        if (t.bot === botName && t.date === date && t.action === "SELL") {
          const pnl = pnlMap.get(gi);
          if (pnl !== undefined) {
            dayPnl += pnl;
            if (pnl > 0) wins++;
            else losses++;
          }
        }
      }

      equity += dayPnl;

      try {
        await client.mutation(api.snapshots.upsert, {
          bot: botName,
          date,
          equity: Math.round(equity * 100) / 100,
          dayPnl: Math.round(dayPnl * 100) / 100,
          tradeCount: dayTrades.length,
          winCount: wins,
          lossCount: losses,
        });
      } catch (err) {
        console.error(`  ERROR upserting snapshot for ${botName} ${date}:`, err);
      }
    }

    botEquities.set(botName, equity);
    console.log(
      `  ${botName}: ${sortedDates.length} days, final equity: $${equity.toFixed(2)}`
    );
  }

  // Step 5: Generate daily aggregates
  console.log("\nGenerating daily aggregates...");
  const sortedAllDates = Array.from(allDates).sort();
  const botCumulativeEquity = new Map<string, number>();
  for (const [botName] of Object.entries(config.bots)) {
    botCumulativeEquity.set(botName, STARTING_EQUITY);
  }

  for (const date of sortedAllDates) {
    let totalPnl = 0;
    let totalTrades = 0;
    let totalWins = 0;
    let totalLosses = 0;

    for (const [botName] of Object.entries(config.bots)) {
      const dates = botDates.get(botName);
      const dayTrades = dates?.get(date);

      if (dayTrades) {
        totalTrades += dayTrades.length;
        let dayPnl = 0;

        for (let gi = 0; gi < allTrades.length; gi++) {
          const t = allTrades[gi];
          if (t.bot === botName && t.date === date && t.action === "SELL") {
            const pnl = pnlMap.get(gi);
            if (pnl !== undefined) {
              dayPnl += pnl;
              if (pnl > 0) totalWins++;
              else totalLosses++;
            }
          }
        }

        totalPnl += dayPnl;
        const prev = botCumulativeEquity.get(botName)!;
        botCumulativeEquity.set(botName, prev + dayPnl);
      }
    }

    let totalEquity = 0;
    for (const eq of botCumulativeEquity.values()) {
      totalEquity += eq;
    }

    try {
      await client.mutation(api.snapshots.upsertAggregate, {
        date,
        totalEquity: Math.round(totalEquity * 100) / 100,
        totalPnl: Math.round(totalPnl * 100) / 100,
        totalTrades,
        totalWins,
        totalLosses,
      });
    } catch (err) {
      console.error(`  ERROR upserting aggregate for ${date}:`, err);
    }
  }

  console.log(`  Generated ${sortedAllDates.length} aggregate snapshots`);

  // Step 6: Update sync state
  console.log("\nUpdating sync state...");
  for (const [botName, botConfig] of Object.entries(config.bots)) {
    const logDir = (botConfig as { logDir: string }).logDir;
    const files = fs
      .readdirSync(logDir)
      .filter((f: string) => f.match(/^trades_\d{8}\.json$/))
      .sort();

    if (files.length > 0) {
      const lastFile = files[files.length - 1];
      const botTrades = allTrades.filter((t) => t.bot === botName);
      const lastTimestamp =
        botTrades.length > 0
          ? botTrades[botTrades.length - 1].timestamp
          : "";

      await client.mutation(api.syncState.update, {
        bot: botName,
        lastSyncedFile: lastFile,
        lastSyncedTimestamp: lastTimestamp,
        lastSyncAt: new Date().toISOString(),
      });
    }
  }

  // Summary
  console.log("\n=== Backfill Complete ===");
  console.log(`Trades inserted: ${totalInserted}`);
  console.log(`Days covered: ${sortedAllDates.length}`);
  console.log(`Date range: ${sortedAllDates[0]} to ${sortedAllDates[sortedAllDates.length - 1]}`);
  for (const [bot, eq] of botEquities) {
    console.log(`  ${bot}: $${eq.toFixed(2)} (${eq >= STARTING_EQUITY ? "+" : ""}$${(eq - STARTING_EQUITY).toFixed(2)})`);
  }
}

main().catch(console.error);
