import type { BrowserOptions, ErrorEvent, Exception, StackFrame } from "@sentry/react";

const LIVE_HOST = "wary-mule-300.convex.site";
// A browser DSN is public by design. It only lets a page send events.
const DSN =
  "https://c79567afdf52217d192bbdb879f3f909@o4511860708474880.ingest.us.sentry.io/4512643684171776";

/**
 * Parts of Sentry this page leaves out: session tracking, breadcrumbs (they record clicks,
 * requests and console lines, which can hold what someone typed) and the locale and time zone.
 */
export const LEFT_OUT = ["BrowserSession", "Breadcrumbs", "CultureContext"];
/** Longest piece of error text that leaves the page. */
const MAX_TEXT = 300;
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
  function: frame.function,
  lineno: frame.lineno,
  colno: frame.colno,
  in_app: frame.in_app,
});

const scrubException = (item: Exception): Exception => ({
  type: item.type,
  value: item.value && scrubText(item.value),
  mechanism: item.mechanism && { type: item.mechanism.type, handled: item.mechanism.handled },
  stacktrace: item.stacktrace?.frames && { frames: item.stacktrace.frames.map(scrubFrame) },
});

/** Runs on every event before it leaves the page. Never changes the event it is given. */
export function scrub(event: ErrorEvent): ErrorEvent {
  const clean = { ...event };
  // A thrown object can contain a whole visit, so nothing free-form is kept.
  for (const field of ["user", "extra", "tags", "logentry", "threads", "breadcrumbs"] as const) {
    delete clean[field];
  }
  if (event.request) {
    const url = event.request.url;
    clean.request = url ? { url: scrubUrl(url) } : {};
  }
  if (event.transaction) clean.transaction = scrubUrl(event.transaction);
  if (event.message) clean.message = scrubText(event.message);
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
  const load = async () => {
    try {
      const Sentry = await import("./sentry");
      Sentry.init(
        sentryOptions(document.querySelector<HTMLMetaElement>('meta[name="build"]')?.content),
      );
      capture = Sentry.captureException;
      for (const error of waiting.splice(0)) capture(error);
    } catch {
      // A blocked error reporter must not interrupt the visit.
    }
  };
  if (document.readyState === "complete") void load();
  else window.addEventListener("load", () => void load(), { once: true });
}

export function reportError(error: unknown) {
  try {
    if (capture) capture(error);
    else if (started && waiting.length < MAX_WAITING) waiting.push(error);
  } catch {
    // Reporting an error must never cause another one.
  }
}
