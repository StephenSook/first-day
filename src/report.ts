import type {
  BrowserOptions,
  ErrorEvent as SentryEvent,
  Exception,
  StackFrame,
} from "@sentry/react";

const LIVE_HOST = "wary-mule-300.convex.site";
// A browser DSN is public by design. It only lets a page send events.
const DSN =
  "https://c79567afdf52217d192bbdb879f3f909@o4511860708474880.ingest.us.sentry.io/4512643684171776";

/**
 * Parts of Sentry this page leaves out: session tracking, breadcrumbs (they record clicks,
 * requests and console lines, which can hold what someone typed) and the locale and time zone.
 */
export const LEFT_OUT = ["BrowserSession", "Breadcrumbs", "CultureContext"];
/** Longest piece of text (a path or a function name) that leaves the page. */
const MAX_TEXT = 300;
/**
 * Sent in place of every error message. A message can hold anything, someone's words included
 * (a broken JSON reply puts its own text in the error), so none leaves the page. The error's
 * type and where it happened are enough to find it.
 */
export const NO_MESSAGE = "(message not sent)";
/**
 * Error types sent as they are: the platform's error classes, the names the Sentry SDK gives
 * non-Error values, and Convex's. Any other name might be someone's words, so it goes as Error.
 */
const TYPES = new Set([
  ...["Error", "TypeError", "SyntaxError", "RangeError", "ReferenceError", "URIError"],
  ...["EvalError", "AggregateError", "InternalError", "ConvexError", "UnhandledRejection"],
  ...["Event", "ErrorEvent", "PromiseRejectionEvent", "WebAssembly.Exception"],
  ...["DOMException", "DOMError", "AbortError", "NotAllowedError", "NotFoundError"],
  ...["NotReadableError", "NotSupportedError", "InvalidStateError", "SecurityError"],
  ...["QuotaExceededError", "NetworkError", "TimeoutError", "EncodingError", "DataCloneError"],
]);
/** Event fields kept as they are; every other field is dropped. None holds page text. */
const KEPT = [
  "event_id",
  "timestamp",
  "platform",
  "level",
  "release",
  "environment",
  "sdk",
] as const;
/** Links between chained errors that the SDK itself names. */
const LINK = /^(cause|errors\[\d+\])$/;
/** Errors kept while Sentry is still loading, so a crash at start is not lost. */
const MAX_WAITING = 5;
/** Context sections kept: what browser, system and device the error happened on. */
const CONTEXTS = ["browser", "os", "device"] as const;

export function scrubText(text: string) {
  return text.replace(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/gi, "[key]").slice(0, MAX_TEXT);
}

/** The address up to the first "?" or "#", where a visit's keys live, with any key left removed. */
export function scrubUrl(url: string) {
  return scrubText(url.split(/[?#]/, 1)[0]);
}

const scrubFrame = (frame: StackFrame): StackFrame => ({
  // An inline script's file name can be the whole page address, including the film key.
  filename: frame.filename && scrubUrl(frame.filename),
  abs_path: frame.abs_path && scrubUrl(frame.abs_path),
  module: frame.module && scrubUrl(frame.module),
  function: frame.function && scrubText(frame.function),
  lineno: frame.lineno,
  colno: frame.colno,
  in_app: frame.in_app,
});

const scrubException = (item: Exception): Exception => {
  const m = item.mechanism;
  return {
    type: item.type && TYPES.has(item.type) ? item.type : "Error",
    value: item.value && NO_MESSAGE,
    mechanism: m && {
      type: /^[\w.]{1,40}$/.test(m.type) ? m.type : "generic",
      handled: m.handled,
      // Kept so chained errors (a cause, or the errors of a group) still show as one report.
      exception_id: m.exception_id,
      parent_id: m.parent_id,
      is_exception_group: m.is_exception_group,
      source: m.source && LINK.test(m.source) ? m.source : undefined,
    },
    stacktrace: item.stacktrace?.frames && { frames: item.stacktrace.frames.map(scrubFrame) },
  };
};

/**
 * Runs on every event before it leaves the page. Never changes the event it is given. Builds a
 * new event from named fields only, so a field nobody listed (culprit, extra, breadcrumbs, a
 * thrown object's contents) never leaves.
 */
export function scrub(event: SentryEvent): SentryEvent {
  const clean: SentryEvent = { type: undefined };
  for (const field of KEPT)
    if (event[field] !== undefined) Object.assign(clean, { [field]: event[field] });
  if (event.request) {
    const url = event.request.url;
    clean.request = url ? { url: scrubUrl(url) } : {};
  }
  if (event.transaction) clean.transaction = scrubUrl(event.transaction);
  if (event.message) clean.message = NO_MESSAGE;
  if (event.contexts) {
    const kept = CONTEXTS.filter((name) => event.contexts?.[name]);
    clean.contexts = Object.fromEntries(kept.map((name) => [name, event.contexts?.[name]]));
  }
  if (event.exception?.values) {
    clean.exception = { values: event.exception.values.map(scrubException) };
  }
  return clean;
}

/** Everything Sentry is started with. The tests start the real package with the same options. */
export function sentryOptions(release?: string): BrowserOptions & { sendDefaultPii: false } {
  return {
    dsn: DSN,
    release,
    environment: "production",
    integrations: (defaults) => defaults.filter(({ name }) => !LEFT_OUT.includes(name)),
    sendDefaultPii: false,
    // Sentry 11 uses these controls in place of sendDefaultPii.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    beforeSend: scrub,
    beforeBreadcrumb: () => null,
  };
}

let started = false;
let capture: typeof import("./sentry").captureException | undefined;
const waiting: unknown[] = [];

/** Starts Sentry on the live production page only, after the page has loaded. */
export function startReports() {
  if (started || !import.meta.env.PROD || location.host !== LIVE_HOST) return;
  started = true;
  // Until Sentry is loaded, errors outside React (a failed start, a lost promise) wait here too.
  const early = (event: ErrorEvent | PromiseRejectionEvent) => {
    const error = "reason" in event ? event.reason : event.error;
    // A cross-origin "Script error." has nothing to report; it must not take a waiting slot.
    if (error != null) reportError(error);
  };
  const stopEarly = () => {
    window.removeEventListener("error", early);
    window.removeEventListener("unhandledrejection", early);
  };
  window.addEventListener("error", early);
  window.addEventListener("unhandledrejection", early);
  const load = async () => {
    try {
      const Sentry = await import("./sentry");
      Sentry.init(
        sentryOptions(document.querySelector<HTMLMetaElement>('meta[name="build"]')?.content),
      );
      // Sentry's own handlers take over from here, so nothing is reported twice.
      stopEarly();
      capture = Sentry.captureException;
      // Each through reportError, so one that throws does not lose the rest.
      for (const error of waiting.splice(0)) reportError(error);
    } catch {
      // A blocked error reporter must not interrupt the visit, or keep errors it cannot send.
      stopEarly();
      waiting.length = 0;
    }
  };
  if (document.readyState === "complete") void load();
  else window.addEventListener("load", () => void load(), { once: true });
}

export function reportError(error: unknown) {
  try {
    if (capture) capture(error);
    // The same error can come from React and from the page; it waits once.
    else if (started && waiting.length < MAX_WAITING && !waiting.includes(error)) {
      waiting.push(error);
    }
  } catch {
    // Reporting an error must never cause another one.
  }
}
