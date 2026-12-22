import type { Breadcrumb, BrowserOptions, ErrorEvent, Exception } from "@sentry/react";

const LIVE_HOST = "wary-mule-300.convex.site";
// A browser DSN is public by design. It only lets a page send events.
const DSN =
  "https://c79567afdf52217d192bbdb879f3f909@o4511860708474880.ingest.us.sentry.io/4512643684171776";

export function scrubUrl(url: string) {
  return url.split(/[?#]/, 1)[0];
}

export function scrubText(text: string) {
  return text.replace(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/gi, "[key]");
}

export function scrubBreadcrumb(b: Breadcrumb): Breadcrumb | null {
  if (b.category === "console") return null;
  const clean = { ...b };
  if (b.message) clean.message = scrubText(b.message);
  if (b.data) {
    const data = { ...b.data };
    for (const field of ["url", "from", "to"]) {
      if (typeof data[field] === "string") data[field] = scrubUrl(data[field]);
    }
    clean.data = data;
  }
  return clean;
}

function scrubException(item: Exception) {
  const clean = { ...item };
  if (item.value) clean.value = scrubText(item.value);
  // An inline script's filename can be the whole page address, including the film key.
  if (item.stacktrace?.frames) {
    clean.stacktrace = {
      ...item.stacktrace,
      frames: item.stacktrace.frames.map((frame) => ({
        ...frame,
        filename: frame.filename && scrubUrl(frame.filename),
        abs_path: frame.abs_path && scrubUrl(frame.abs_path),
      })),
    };
  }
  return clean;
}

export function scrub(event: ErrorEvent): ErrorEvent {
  const clean = { ...event };
  delete clean.user;
  // A thrown object can contain a whole visit. Keep only the page address from the request.
  delete clean.extra;
  if (event.request) {
    const url = event.request.url;
    clean.request = url ? { url: scrubUrl(url) } : {};
  }
  if (event.message) clean.message = scrubText(event.message);
  if (event.exception?.values) {
    clean.exception = {
      ...event.exception,
      values: event.exception.values.map(scrubException),
    };
  }
  if (event.breadcrumbs) {
    clean.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb).filter((b) => b !== null);
  }
  return clean;
}

let capture: typeof import("./sentry").captureException | undefined;

export function startReports() {
  if (!import.meta.env.PROD || location.host !== LIVE_HOST) return;
  window.addEventListener(
    "load",
    async () => {
      const options: BrowserOptions & { sendDefaultPii: false } = {
        dsn: DSN,
        release: document.querySelector<HTMLMetaElement>('meta[name="build"]')?.content,
        environment: "production",
        integrations: (defaults) => defaults.filter(({ name }) => name !== "BrowserSession"),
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
        beforeBreadcrumb: scrubBreadcrumb,
      };
      try {
        const Sentry = await import("./sentry");
        Sentry.init(options);
        capture = Sentry.captureException;
      } catch {
        // A blocked error reporter must not interrupt the visit.
      }
    },
    { once: true },
  );
}

export function reportError(error: unknown) {
  capture?.(error);
}
