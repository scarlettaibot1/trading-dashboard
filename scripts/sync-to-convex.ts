/**
 * Sync script: reads new trade logs and pushes to Convex.
 * Run via launchd every 5 minutes during market hours.
 *
 * Usage: npx tsx scripts/sync-to-convex.ts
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
  return timestamp.split("T")[0];
}

async function syncBot(botName: string, logDir: string) {
  console.log(`Syncing ${botName}...`);

  if (!fs.existsSync(logDir)) {
    console.warn(`  Log directory not found: ${logDir}`);
    return;
  }

  // Get last sync state
  const syncStates = await client.query(api.syncState.getStatus, {});
  const botState = syncStates.find((s: { bot: string }) => s.bot === botName);
  const lastTimestamp = botState?.lastSyncedTimestamp || "";

  const files = fs
    .readdirSync(logDir)
    .filter((f: string) => f.match(/^trades_\d{8}\.json$/))
    .sort();

  if (files.length === 0) {
    console.log("  No trade files found");
    return;
  }

  let newTrades: Array<{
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
    pnl?: number;
  }> = [];

  // Also load recent buys for P&L calculation
  const recentBuys: Map<string, Array<{ price: number; qty: number }>> =
    new Map();

  for (const file of files) {
    const filePath = path.join(logDir, file);
    try {
      let content = fs.readFileSync(filePath, "utf-8").trim();
      if (content.includes("][")) {
        content = content.replace(/\]\s*\[/g, ",");
      }
      const raw = JSON.parse(content) as RawTrade[];
      for (const trade of raw) {
        if (!trade.timestamp) continue;
        if (trade.price === undefined || trade.price === null) continue;
        if (trade.qty === undefined || trade.qty === null || isNaN(trade.qty)) continue;

        // Track all buys for P&L matching
        if (trade.action === "BUY") {
          const key = `${botName}_${trade.symbol}`;
          if (!recentBuys.has(key)) recentBuys.set(key, []);
          recentBuys
            .get(key)!
            .push({ price: trade.price, qty: Math.abs(trade.qty) });
        }

        // Only push trades newer than last sync
        if (trade.timestamp > lastTimestamp) {
          const date = getMarketDate(trade.timestamp);
          const strategy = trade.strategy || "Unknown";
          const tradeKey = `${botName}_${trade.timestamp}_${trade.symbol}_${trade.action}`;

          let pnl: number | undefined;
          if (trade.action === "SELL") {
            const key = `${botName}_${trade.symbol}`;
            const stack = recentBuys.get(key);
            if (stack && stack.length > 0) {
              let remainingQty = Math.abs(trade.qty);
              let totalPnl = 0;
              while (remainingQty > 0 && stack.length > 0) {
                const entry = stack[0];
                const matchQty = Math.min(remainingQty, entry.qty);
                totalPnl += (trade.price - entry.price) * matchQty;
                entry.qty -= matchQty;
                remainingQty -= matchQty;
                if (entry.qty <= 0) stack.shift();
              }
              pnl = Math.round(totalPnl * 100) / 100;
            }
          }

          newTrades.push({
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
            pnl,
          });
        }
      }
    } catch (err) {
      console.warn(`  ERROR parsing ${file}:`, err);
    }
  }

  if (newTrades.length === 0) {
    console.log("  No new trades");
    await client.mutation(api.syncState.update, {
      bot: botName,
      lastSyncedFile: files[files.length - 1],
      lastSyncedTimestamp: lastTimestamp || new Date().toISOString(),
      lastSyncAt: new Date().toISOString(),
    });
    return;
  }

  console.log(`  Found ${newTrades.length} new trades`);

  // Push in batches
  let inserted = 0;
  for (let i = 0; i < newTrades.length; i += BATCH_SIZE) {
    const batch = newTrades.slice(i, i + BATCH_SIZE);
    try {
      const result = await client.mutation(api.trades.upsertBatch, {
        trades: batch,
      });
      inserted += result.inserted;
    } catch (err) {
      console.error(`  ERROR inserting batch:`, err);
      // Retry once
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const result = await client.mutation(api.trades.upsertBatch, {
          trades: batch,
        });
        inserted += result.inserted;
      } catch (retryErr) {
        console.error(`  RETRY FAILED:`, retryErr);
      }
    }
  }

  // Update sync state
  const lastTrade = newTrades[newTrades.length - 1];
  await client.mutation(api.syncState.update, {
    bot: botName,
    lastSyncedFile: files[files.length - 1],
    lastSyncedTimestamp: lastTrade.timestamp,
    lastSyncAt: new Date().toISOString(),
  });

  console.log(`  Inserted ${inserted} trades`);
}

async function main() {
  const now = new Date().toISOString();
  console.log(`[${now}] Starting sync...`);

  for (const [botName, botConfig] of Object.entries(config.bots)) {
    try {
      await syncBot(botName, (botConfig as { logDir: string }).logDir);
    } catch (err) {
      console.error(`Error syncing ${botName}:`, err);
    }
  }

  console.log("Sync complete.\n");
}

main().catch(console.error);
