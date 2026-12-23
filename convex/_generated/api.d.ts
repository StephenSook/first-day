/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as caller from "../caller.js";
import type * as crons from "../crons.js";
import type * as hedra from "../hedra.js";
import type * as hedraSpecs from "../hedraSpecs.js";
import type * as http from "../http.js";
import type * as limits from "../limits.js";
import type * as listen from "../listen.js";
import type * as report from "../report.js";
import type * as speech from "../speech.js";
import type * as text from "../text.js";
import type * as texting_photonSeats from "../texting/photonSeats.js";
import type * as texting_photonWebhook from "../texting/photonWebhook.js";
import type * as visits from "../visits.js";
import type * as work from "../work.js";
import type * as workSpec from "../workSpec.js";
import type * as workStore from "../workStore.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  caller: typeof caller;
  crons: typeof crons;
  hedra: typeof hedra;
  hedraSpecs: typeof hedraSpecs;
  http: typeof http;
  limits: typeof limits;
  listen: typeof listen;
  report: typeof report;
  speech: typeof speech;
  text: typeof text;
  "texting/photonSeats": typeof texting_photonSeats;
  "texting/photonWebhook": typeof texting_photonWebhook;
  visits: typeof visits;
  work: typeof work;
  workSpec: typeof workSpec;
  workStore: typeof workStore;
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

export declare const components: {
  staticHosting: import("@convex-dev/static-hosting/_generated/component.js").ComponentApi<"staticHosting">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
