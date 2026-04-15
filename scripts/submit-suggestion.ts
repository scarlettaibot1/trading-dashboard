/**
 * submit-suggestion.ts
 *
 * CLI tool for bots (or Scarlet) to submit parameter change suggestions
 * to the trading dashboard approval workflow.
 *
 * Usage:
 *   npx tsx scripts/submit-suggestion.ts --bot scalping \
 *     --type param_change \
 *     --strategy VWAPBounce \
 *     --title "Increase max position size for VWAPBounce" \
 *     --description "Win rate is 68% over last 14 days with avg win $92..." \
 *     --evidence "14-day stats:\n  Win rate: 68.2%\n  Avg win: $92\n  ..." \
 *     --config-path "strategies.VWAPBounce.max_position_size" \
 *     --current-value "100" \
 *     --proposed-value "150" \
 *     --priority high
 *
 *   # Or pipe JSON via stdin:
 *   echo '{"bot":"scalping","type":"observation","title":"...","description":"...","evidence":"...","priority":"medium"}' \
 *     | npx tsx scripts/submit-suggestion.ts --stdin
 *
 * Types: param_change | strategy_toggle | risk_adjustment | observation
 * Priorities: low | medium | high | critical
 *
 * Bots NEVER self-edit config. This script ONLY creates a proposal
 * in the dashboard for Quaid to approve or reject.
 */

import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";

const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL;
if (!CONVEX_URL) {
  console.error("ERROR: NEXT_PUBLIC_CONVEX_URL not set");
  process.exit(1);
}

const client = new ConvexHttpClient(CONVEX_URL);

interface SuggestionInput {
  bot: string;
  strategy?: string;
  type: string;
  title: string;
  description: string;
  evidence: string;
  currentValue?: string;
  proposedValue?: string;
  configPath?: string;
  priority: string;
  expiresInDays?: number;
}

function parseArgs(): SuggestionInput {
  const args = process.argv.slice(2);

  // Check for --stdin mode
  if (args.includes("--stdin")) {
    // Read from stdin (handled in main)
    return {} as SuggestionInput;
  }

  const get = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined;
  };

  const bot = get("--bot");
  const type = get("--type");
  const title = get("--title");
  const description = get("--description");
  const evidence = get("--evidence");
  const priority = get("--priority") ?? "medium";

  if (!bot || !type || !title || !description || !evidence) {
    console.error(
      "Required flags: --bot, --type, --title, --description, --evidence"
    );
    console.error(
      "Optional: --strategy, --config-path, --current-value, --proposed-value, --priority, --expires-in-days"
    );
    process.exit(1);
  }

  return {
    bot,
    strategy: get("--strategy"),
    type,
    title,
    description,
    evidence,
    currentValue: get("--current-value"),
    proposedValue: get("--proposed-value"),
    configPath: get("--config-path"),
    priority,
    expiresInDays: get("--expires-in-days")
      ? parseInt(get("--expires-in-days")!, 10)
      : undefined,
  };
}

async function readStdin(): Promise<SuggestionInput> {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => {
      try {
        resolve(JSON.parse(data));
      } catch (e) {
        reject(new Error(`Failed to parse stdin JSON: ${e}`));
      }
    });
    process.stdin.on("error", reject);
  });
}

async function main() {
  const isStdin = process.argv.includes("--stdin");
  const input = isStdin ? await readStdin() : parseArgs();

  // Validate required fields
  const required = ["bot", "type", "title", "description", "evidence", "priority"];
  for (const field of required) {
    if (!(input as unknown as Record<string, unknown>)[field]) {
      console.error(`Missing required field: ${field}`);
      process.exit(1);
    }
  }

  // Validate type
  const validTypes = ["param_change", "strategy_toggle", "risk_adjustment", "observation"];
  if (!validTypes.includes(input.type)) {
    console.error(
      `Invalid type "${input.type}". Must be one of: ${validTypes.join(", ")}`
    );
    process.exit(1);
  }

  // Validate priority
  const validPriorities = ["low", "medium", "high", "critical"];
  if (!validPriorities.includes(input.priority)) {
    console.error(
      `Invalid priority "${input.priority}". Must be one of: ${validPriorities.join(", ")}`
    );
    process.exit(1);
  }

  // Calculate expiry if provided
  let expiresAt: string | undefined;
  if (input.expiresInDays) {
    const expiry = new Date();
    expiry.setDate(expiry.getDate() + input.expiresInDays);
    expiresAt = expiry.toISOString();
  }

  // Submit to Convex
  const result = await client.mutation(api.botSuggestions.submit, {
    bot: input.bot,
    strategy: input.strategy,
    type: input.type,
    title: input.title,
    description: input.description,
    evidence: input.evidence,
    currentValue: input.currentValue,
    proposedValue: input.proposedValue,
    configPath: input.configPath,
    priority: input.priority,
    expiresAt,
  });

  console.log(`Suggestion submitted: ${result.id}`);
  console.log(`  Bot: ${input.bot}`);
  console.log(`  Type: ${input.type}`);
  console.log(`  Title: ${input.title}`);
  console.log(`  Priority: ${input.priority}`);
  if (expiresAt) {
    console.log(`  Expires: ${expiresAt}`);
  }
}

main().catch((err) => {
  console.error("Failed to submit suggestion:", err);
  process.exit(1);
});
