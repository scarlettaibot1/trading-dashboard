/**
 * Seed snapshots script: generates daily equity snapshots from trade history.
 * Reads all trade logs, calculates running equity per bot per day,
 * and upserts to Convex dailySnapshots and dailyAggregate tables.
 *
 * This is separate from backfill.ts — run this when you need to
 * regenerate snapshots without re-importing trades (e.g., after
 * fixing P&L calculations, or after a manual data correction).
 *
 * Usage: npx tsx scripts/seed-snapshots.ts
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

interface ParsedTrade {
  action: string;
  symbol: string;
  qty: number;
  price: number;
  reason: string;
  strategy: string;
  timestamp: string;
  bot: string;
  date: string;
}

function getMarketDate(timestamp: string): string {
  // Timestamps from bots are in PT. During market hours (6:30 AM - 1 PM PT)
  // the PT calendar date IS the market date in ET.
  return timestamp.split("T")[0];
}

function calculatePnl(
  trades: ParsedTrade[]
): Map<number, number> {
  // FIFO matching of buys to sells per bot+symbol
  const positions: Map<
    string,
    Array<{ price: number; qty: number }>
  > = new Map();
  const pnlMap = new Map<number, number>();

  for (let i = 0; i < trades.length; i++) {
    const trade = trades[i];
    const key = `${trade.bot}_${trade.symbol}`;
    const absQty = Math.abs(trade.qty);

    if (trade.action === "BUY") {
      if (!positions.has(key)) positions.set(key, []);
      positions.get(key)!.push({ price: trade.price, qty: absQty });
    } else if (trade.action === "SELL") {
      const stack = positions.get(key);
      if (stack && stack.length > 0) {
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
    }
  }

  return pnlMap;
}

async function main() {
  console.log("=== Seed Equity Snapshots ===\n");
  console.log(`Starting equity per bot: $${STARTING_EQUITY.toLocaleString()}`);
  console.log(`Convex URL: ${CONVEX_URL}\n`);

  // Step 1: Read all trade logs from all bots
  const allTrades: ParsedTrade[] = [];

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
          if (trade.price === undefined || trade.price === null) continue;
          if (trade.qty === undefined || trade.qty === null || isNaN(trade.qty)) continue;

          allTrades.push({
            action: trade.action,
            symbol: trade.symbol,
            qty: Math.abs(trade.qty),
            price: trade.price,
            reason: trade.reason || "",
            strategy: trade.strategy || "Unknown",
            timestamp: trade.timestamp,
            bot: botName,
            date: getMarketDate(trade.timestamp),
          });
        }
      } catch (err) {
        console.warn(`  ERROR parsing ${file}:`, err);
      }
    }
  }

  // Sort all trades chronologically
  allTrades.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  console.log(`\nTotal trades found across all bots: ${allTrades.length}`);

  // Step 2: Calculate P&L for sell trades via FIFO matching
  console.log("Calculating P&L by matching buys to sells (FIFO)...");
  const pnlMap = calculatePnl(allTrades);
  console.log(`  Calculated P&L for ${pnlMap.size} sell trades`);

  // Step 3: Group trades by bot and date
  const botDates = new Map<string, Map<string, number[]>>();
  for (let i = 0; i < allTrades.length; i++) {
    const t = allTrades[i];
    if (!botDates.has(t.bot)) botDates.set(t.bot, new Map());
    const dates = botDates.get(t.bot)!;
    if (!dates.has(t.date)) dates.set(t.date, []);
    dates.get(t.date)!.push(i); // store global index for pnlMap lookup
  }

  // Step 4: Generate per-bot daily snapshots
  console.log("\nGenerating daily snapshots...");
  const allDates = new Set<string>();
  const botEquities = new Map<string, number>();
  let totalSnapshotsUpserted = 0;

  for (const [botName] of Object.entries(config.bots)) {
    const dates = botDates.get(botName);
    if (!dates) {
      console.log(`  ${botName}: no trades found, skipping`);
      botEquities.set(botName, STARTING_EQUITY);
      continue;
    }

    let equity = STARTING_EQUITY;
    const sortedDates = Array.from(dates.keys()).sort();

    for (const date of sortedDates) {
      allDates.add(date);
      const tradeIndices = dates.get(date)!;

      // Sum P&L for sells on this day
      let dayPnl = 0;
      let wins = 0;
      let losses = 0;
      let tradeCount = tradeIndices.length;

      for (const gi of tradeIndices) {
        const t = allTrades[gi];
        if (t.action === "SELL") {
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
          tradeCount,
          winCount: wins,
          lossCount: losses,
        });
        totalSnapshotsUpserted++;
      } catch (err) {
        console.error(`  ERROR upserting snapshot for ${botName} ${date}:`, err);
      }
    }

    botEquities.set(botName, equity);
    console.log(
      `  ${botName}: ${sortedDates.length} days, final equity: $${equity.toFixed(2)} (${equity >= STARTING_EQUITY ? "+" : ""}$${(equity - STARTING_EQUITY).toFixed(2)})`
    );
  }

  // Step 5: Generate daily aggregates
  console.log("\nGenerating daily aggregates...");
  const sortedAllDates = Array.from(allDates).sort();
  const botCumulativeEquity = new Map<string, number>();
  for (const [botName] of Object.entries(config.bots)) {
    botCumulativeEquity.set(botName, STARTING_EQUITY);
  }

  let totalAggregatesUpserted = 0;

  for (const date of sortedAllDates) {
    let totalPnl = 0;
    let totalTrades = 0;
    let totalWins = 0;
    let totalLosses = 0;

    for (const [botName] of Object.entries(config.bots)) {
      const dates = botDates.get(botName);
      const tradeIndices = dates?.get(date);

      if (tradeIndices) {
        totalTrades += tradeIndices.length;
        let dayPnl = 0;

        for (const gi of tradeIndices) {
          const t = allTrades[gi];
          if (t.action === "SELL") {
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
      totalAggregatesUpserted++;
    } catch (err) {
      console.error(`  ERROR upserting aggregate for ${date}:`, err);
    }
  }

  console.log(`  Generated ${totalAggregatesUpserted} aggregate snapshots`);

  // Summary
  console.log("\n=== Seed Snapshots Complete ===");
  console.log(`Per-bot snapshots upserted: ${totalSnapshotsUpserted}`);
  console.log(`Aggregate snapshots upserted: ${totalAggregatesUpserted}`);
  console.log(`Days covered: ${sortedAllDates.length}`);
  if (sortedAllDates.length > 0) {
    console.log(`Date range: ${sortedAllDates[0]} to ${sortedAllDates[sortedAllDates.length - 1]}`);
  }
  console.log("\nFinal equity per bot:");
  for (const [bot, eq] of botEquities) {
    console.log(`  ${bot}: $${eq.toFixed(2)} (${eq >= STARTING_EQUITY ? "+" : ""}$${(eq - STARTING_EQUITY).toFixed(2)})`);
  }
  let combinedEquity = 0;
  for (const eq of botEquities.values()) {
    combinedEquity += eq;
  }
  console.log(`  COMBINED: $${combinedEquity.toFixed(2)} (${combinedEquity >= STARTING_EQUITY * 3 ? "+" : ""}$${(combinedEquity - STARTING_EQUITY * 3).toFixed(2)})`);
}

main().catch(console.error);
