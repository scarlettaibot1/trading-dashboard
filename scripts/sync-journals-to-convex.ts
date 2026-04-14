/**
 * sync-journals-to-convex.ts
 *
 * Parses bot markdown journals and incidents from the per-bot memory/ directories
 * and upserts them into Convex (botJournals + botIncidents tables).
 *
 * Usage:
 *   npx tsx scripts/sync-journals-to-convex.ts                  # Today only
 *   npx tsx scripts/sync-journals-to-convex.ts --backfill       # All available dates
 *   npx tsx scripts/sync-journals-to-convex.ts --date 2026-04-14
 *   npx tsx scripts/sync-journals-to-convex.ts --since 2026-04-01
 */

import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import * as fs from "fs";
import * as path from "path";

// ── Config ──

const WORKSPACE = "/Users/kade/.openclaw/workspace/projects";

const BOTS: Record<string, { memoryDir: string }> = {
  scalping: {
    memoryDir: path.join(WORKSPACE, "algo-trading-scalping/memory"),
  },
  swing: {
    memoryDir: path.join(WORKSPACE, "algo-trading-swing/memory"),
  },
  intraday: {
    memoryDir: path.join(WORKSPACE, "algo-trading-intraday/memory"),
  },
};

const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL;
if (!CONVEX_URL) {
  console.error("ERROR: NEXT_PUBLIC_CONVEX_URL not set");
  process.exit(1);
}

const client = new ConvexHttpClient(CONVEX_URL);

// ── Journal Parsing ──

interface ParsedJournal {
  bot: string;
  date: string;
  dayOfWeek: string;
  tradeCount: number;
  buyCount: number;
  sellCount: number;
  estimatedPnl: number | undefined;
  equity: number | undefined;
  symbols: string[];
  strategies: string[];
  incidentCount: number;
  rawMarkdown: string;
}

function parseJournalMarkdown(
  bot: string,
  date: string,
  markdown: string
): ParsedJournal {
  const lines = markdown.split("\n");

  // Extract day of week
  const dayMatch = markdown.match(/\*\*Day:\*\*\s*(\w+)/);
  const dayOfWeek = dayMatch?.[1] ?? "Unknown";

  // Extract trade counts
  const tradeMatch = markdown.match(
    /\*\*Trades:\*\*\s*(\d+)\s*\((\d+)\s*buys?,\s*(\d+)\s*sells?\)/
  );
  const tradeCount = tradeMatch ? parseInt(tradeMatch[1]) : 0;
  const buyCount = tradeMatch ? parseInt(tradeMatch[2]) : 0;
  const sellCount = tradeMatch ? parseInt(tradeMatch[3]) : 0;

  // Extract estimated P&L
  const pnlMatch = markdown.match(
    /\*\*Estimated P&L:\*\*\s*([+-]?\$[\d,.]+)/
  );
  let estimatedPnl: number | undefined;
  if (pnlMatch) {
    estimatedPnl = parseFloat(pnlMatch[1].replace(/[$,]/g, ""));
  }

  // Extract equity
  const equityMatch = markdown.match(/\*\*Equity:\*\*\s*\$?([\d,.]+)/);
  let equity: number | undefined;
  if (equityMatch) {
    equity = parseFloat(equityMatch[1].replace(/,/g, ""));
  }

  // Extract symbols
  const symbolMatch = markdown.match(/\*\*Symbols:\*\*\s*(.+)/);
  const symbols = symbolMatch
    ? symbolMatch[1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  // Extract strategies from Strategy Breakdown section
  const strategies: string[] = [];
  const strategyRegex = /\*\*(\w+)\*\*:/g;
  const breakdownStart = markdown.indexOf("## Strategy Breakdown");
  if (breakdownStart !== -1) {
    const breakdownSection = markdown.slice(
      breakdownStart,
      markdown.indexOf("##", breakdownStart + 1) === -1
        ? undefined
        : markdown.indexOf("##", breakdownStart + 5)
    );
    let match;
    while ((match = strategyRegex.exec(breakdownSection)) !== null) {
      if (!strategies.includes(match[1])) {
        strategies.push(match[1]);
      }
    }
  }

  // Count incidents in the journal's Incidents section
  let incidentCount = 0;
  const incidentsStart = markdown.indexOf("## Incidents");
  if (incidentsStart !== -1) {
    const incidentsEnd = markdown.indexOf("##", incidentsStart + 5);
    const incidentsSection = markdown.slice(
      incidentsStart,
      incidentsEnd === -1 ? undefined : incidentsEnd
    );
    incidentCount = (incidentsSection.match(/^- \*\*/gm) || []).length;
  }

  return {
    bot,
    date,
    dayOfWeek,
    tradeCount,
    buyCount,
    sellCount,
    estimatedPnl,
    equity,
    symbols,
    strategies,
    incidentCount,
    rawMarkdown: markdown,
  };
}

// ── Incident Parsing ──

interface ParsedIncident {
  bot: string;
  date: string;
  category: string;
  timestamp: string;
  detail: string;
  symbol: string | undefined;
}

function normalizeCategory(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

function extractSymbol(detail: string): string | undefined {
  // Try to extract a stock symbol from the detail line
  const patterns = [
    /POSITION:\s+(\w+)\s/,
    /holds\s+(\w+)\s/,
    /symbol=(\w+)/i,
    /:\s+(\w+)\s+[-\d]+sh/,
  ];
  for (const p of patterns) {
    const m = detail.match(p);
    if (m && m[1].length <= 5 && m[1] === m[1].toUpperCase()) {
      return m[1];
    }
  }
  return undefined;
}

function parseIncidentMarkdown(
  bot: string,
  date: string,
  markdown: string
): ParsedIncident[] {
  const incidents: ParsedIncident[] = [];
  const lines = markdown.split("\n");

  let currentCategory = "";

  for (const line of lines) {
    // Category header: ## Category Name (count)
    const catMatch = line.match(/^## (.+?)\s*\(\d+\)/);
    if (catMatch) {
      currentCategory = normalizeCategory(catMatch[1]);
      continue;
    }

    // Incident line: - `timestamp` detail text
    const incMatch = line.match(/^- `([\d\s:-]+)`\s+(.+)/);
    if (incMatch && currentCategory) {
      incidents.push({
        bot,
        date,
        category: currentCategory,
        timestamp: incMatch[1].trim(),
        detail: incMatch[2].trim(),
        symbol: extractSymbol(incMatch[2]),
      });
    }
  }

  return incidents;
}

// ── Main ──

async function syncBot(
  bot: string,
  memoryDir: string,
  dates: string[],
  useBackfillMode: boolean
): Promise<{ journals: number; incidents: number }> {
  let journalsSynced = 0;
  let incidentsSynced = 0;

  for (const date of dates) {
    const journalPath = path.join(memoryDir, "journal", `${date}.md`);
    const incidentPath = path.join(memoryDir, "incidents", `${date}.md`);
    const now = new Date().toISOString();

    // Sync journal
    if (fs.existsSync(journalPath)) {
      const markdown = fs.readFileSync(journalPath, "utf-8");
      const parsed = parseJournalMarkdown(bot, date, markdown);

      await client.mutation(api.botJournals.upsert, {
        ...parsed,
        syncedAt: now,
      });
      journalsSynced++;
    }

    // Sync incidents
    if (fs.existsSync(incidentPath)) {
      const markdown = fs.readFileSync(incidentPath, "utf-8");
      const parsed = parseIncidentMarkdown(bot, date, markdown);

      if (parsed.length > 0) {
        if (useBackfillMode) {
          // Backfill mode: clear first, then insert without dedup (avoids read limits)
          await client.mutation(api.botIncidents.clearForDate, { bot, date });
          for (let i = 0; i < parsed.length; i += 20) {
            const batch = parsed.slice(i, i + 20).map((inc) => ({
              ...inc,
              syncedAt: now,
            }));
            await client.mutation(api.botIncidents.insertBatch, {
              incidents: batch,
            });
          }
        } else {
          // Normal mode: dedup upsert
          for (let i = 0; i < parsed.length; i += 20) {
            const batch = parsed.slice(i, i + 20).map((inc) => ({
              ...inc,
              syncedAt: now,
            }));
            await client.mutation(api.botIncidents.upsertBatch, {
              incidents: batch,
            });
          }
        }
        incidentsSynced += parsed.length;
      }
    }
  }

  return { journals: journalsSynced, incidents: incidentsSynced };
}

function getAvailableDates(memoryDir: string): string[] {
  const journalDir = path.join(memoryDir, "journal");
  if (!fs.existsSync(journalDir)) return [];

  return fs
    .readdirSync(journalDir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.replace(".md", ""))
    .sort();
}

async function main() {
  const args = process.argv.slice(2);
  const isBackfill = args.includes("--backfill");
  const dateIdx = args.indexOf("--date");
  const sinceIdx = args.indexOf("--since");

  console.log("=== Bot Journal/Incident Sync to Convex ===\n");

  let totalJournals = 0;
  let totalIncidents = 0;

  for (const [bot, config] of Object.entries(BOTS)) {
    const { memoryDir } = config;

    if (!fs.existsSync(memoryDir)) {
      console.log(`[${bot}] Memory dir not found: ${memoryDir} — skipping`);
      continue;
    }

    let dates: string[];

    if (isBackfill) {
      dates = getAvailableDates(memoryDir);
      if (sinceIdx !== -1 && args[sinceIdx + 1]) {
        const since = args[sinceIdx + 1];
        dates = dates.filter((d) => d >= since);
      }
    } else if (dateIdx !== -1 && args[dateIdx + 1]) {
      dates = [args[dateIdx + 1]];
    } else {
      // Default: today
      const today = new Date()
        .toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
      dates = [today];
    }

    console.log(`[${bot}] Syncing ${dates.length} date(s)...`);

    const result = await syncBot(bot, memoryDir, dates, isBackfill);
    totalJournals += result.journals;
    totalIncidents += result.incidents;

    console.log(
      `[${bot}] Done: ${result.journals} journals, ${result.incidents} incidents`
    );
  }

  console.log(
    `\n=== Total: ${totalJournals} journals, ${totalIncidents} incidents synced ===`
  );
}

main().catch((err) => {
  console.error("Sync failed:", err);
  process.exit(1);
});
