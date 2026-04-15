/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as botIncidents from "../botIncidents.js";
import type * as botJournals from "../botJournals.js";
import type * as botSuggestions from "../botSuggestions.js";
import type * as crons from "../crons.js";
import type * as snapshots from "../snapshots.js";
import type * as stats from "../stats.js";
import type * as syncState from "../syncState.js";
import type * as trades from "../trades.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  botIncidents: typeof botIncidents;
  botJournals: typeof botJournals;
  botSuggestions: typeof botSuggestions;
  crons: typeof crons;
  snapshots: typeof snapshots;
  stats: typeof stats;
  syncState: typeof syncState;
  trades: typeof trades;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
