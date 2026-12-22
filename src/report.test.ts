import { afterEach, expect, test, vi } from "vitest";
import {
  LEFT_OUT,
  NO_MESSAGE,
  reportError,
  scrub,
  scrubText,
  scrubUrl,
  sentryOptions,
  startReports,
} from "./report";

const { imported, init, captureException } = vi.hoisted(() => ({
  imported: vi.fn(),
  init: vi.fn(),
  captureException: vi.fn(),
}));
vi.mock("@sentry/react", () => {
  imported();
  return { init, captureException };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const token = "e172f70a-921a-44a4-a499-bd2ed7fd4db4";
const filmKey = "B640EA62-4CA4-4ECF-A49D-C4304307AF6A";
const film = `/film#${filmKey}`;
const join = `/#with=${token}.${filmKey}`;

test("the address stops at the first query or fragment", () => {
  expect(scrubUrl(film)).toBe("/film");
  expect(scrubUrl(join)).toBe("/");
  expect(scrubUrl("/made?x=1")).toBe("/made");
  expect(scrubUrl(`/film?x=1#${filmKey}`)).toBe("/film");
  expect(scrubUrl("/made")).toBe("/made");
});

test("a key left in the path, or after an escaped # or ?, is removed too", () => {
  expect(scrubUrl(`/film/${filmKey}`)).toBe("/film/[key]");
  expect(scrubUrl(`/%23with=${token}.${filmKey}`)).toBe("/%23with=[key].[key]");
  expect(scrubUrl(`/film%3F${filmKey}`)).toBe("/film%3F[key]");
});

test("messages lose every key, in either case, and long text is cut", () => {
  expect(scrubText(`could not open ${token}.${filmKey}`)).toBe("could not open [key].[key]");
  expect(scrubText("x".repeat(1000))).toHaveLength(300);
});

test("reports keep the error and the path, and nothing free-form", () => {
  const event = {
    type: undefined,
    request: {
      url: film,
      query_string: "x=1",
      cookies: { visit: token },
      headers: { Referer: join },
    },
    user: { id: token },
    extra: { words: "private note" },
    tags: { said: "private note" },
    logentry: { message: "private note" },
    threads: { values: [{ name: "private note" }] },
    transaction: film,
    contexts: {
      browser: { name: "Safari" },
      os: { name: "iOS" },
      culture: { timezone: "America/New_York" },
      react: { componentStack: "private note" },
      visit: { token },
    },
    message: `failed ${token}`,
    exception: {
      values: [
        {
          type: "Error",
          value: filmKey,
          mechanism: { type: "onerror", handled: false, data: { words: "private note" } },
        },
        { value: `visit ${token}` },
      ],
    },
    breadcrumbs: [{ category: "ui.input", message: "private note" }],
    // Fields nobody listed leave nothing, whatever they hold.
    culprit: film,
    fingerprint: ["private note"],
    modules: { "private note": "1" },
    event_id: "abc123",
    level: "error" as const,
    release: "test-build",
  };
  const original = structuredClone(event);
  expect(scrub(event)).toEqual({
    event_id: "abc123",
    level: "error",
    release: "test-build",
    request: { url: "/film" },
    transaction: "/film",
    contexts: { browser: { name: "Safari" }, os: { name: "iOS" } },
    message: NO_MESSAGE,
    exception: {
      values: [
        { type: "Error", value: NO_MESSAGE, mechanism: { type: "onerror", handled: false } },
        { type: "Error", value: NO_MESSAGE },
      ],
    },
  });
  expect(JSON.stringify(scrub(event))).not.toContain("private note");
  expect(JSON.stringify(scrub(event))).not.toContain(filmKey);
  expect(event).toEqual(original);
});

test("no error message leaves the page, but chained errors stay linked", () => {
  const clean = scrub({
    type: undefined,
    exception: {
      values: [
        {
          type: "SyntaxError",
          value: 'Unexpected end of JSON input: "plant the marigold',
          mechanism: { type: "chained", source: "cause", exception_id: 1, parent_id: 0 },
        },
        {
          type: "plant the marigold",
          value: "x",
          mechanism: { type: "chained", source: "words: plant the marigold", exception_id: 2 },
        },
        { type: "AggregateError", mechanism: { type: "generic", is_exception_group: true } },
        // One word, or words joined by dots, is still not a known error type.
        { type: "marigold", mechanism: { type: "plant the marigold" } },
        { type: "plant.the.marigold" },
      ],
    },
  });
  expect(clean.exception?.values).toEqual([
    {
      type: "SyntaxError",
      value: NO_MESSAGE,
      mechanism: { type: "chained", source: "cause", exception_id: 1, parent_id: 0 },
    },
    { type: "Error", value: NO_MESSAGE, mechanism: { type: "chained", exception_id: 2 } },
    { type: "AggregateError", mechanism: { type: "generic", is_exception_group: true } },
    { type: "Error", mechanism: { type: "generic" } },
    { type: "Error" },
  ]);
  expect(JSON.stringify(clean)).not.toContain("marigold");
});

test("stack frames keep where the error happened and nothing around it", () => {
  const frames = [
    {
      filename: film,
      abs_path: join,
      module: `film#${filmKey}`,
      function: "say",
      lineno: 23,
      colno: 4,
      in_app: true,
      vars: { words: "private note" },
      context_line: "private note",
      pre_context: ["private note"],
      post_context: ["private note"],
    },
  ];
  const clean = scrub({ type: undefined, exception: { values: [{ stacktrace: { frames } }] } });
  expect(clean.exception?.values?.[0].stacktrace?.frames).toEqual([
    {
      filename: "/film",
      abs_path: "/",
      module: "film",
      function: "say",
      lineno: 23,
      colno: 4,
      in_app: true,
    },
  ]);
  expect(frames[0].filename).toBe(film);
});

test("Sentry starts without sessions, breadcrumbs or the locale", () => {
  const options = sentryOptions("test-build");
  const kept = { name: "GlobalHandlers" };
  const all = [kept, ...LEFT_OUT.map((name) => ({ name }))];
  expect(typeof options.integrations === "function" && options.integrations(all)).toEqual([kept]);
  expect(options.beforeBreadcrumb?.({ category: "ui.click", message: "private note" }, {})).toBe(
    null,
  );
  expect(options).toMatchObject({
    release: "test-build",
    environment: "production",
    sendDefaultPii: false,
    beforeSend: scrub,
  });
});

test("only the live production page imports Sentry, after load, once", async () => {
  const state = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  vi.stubEnv("PROD", true);
  startReports();
  window.dispatchEvent(new Event("load"));
  await vi.dynamicImportSettled();
  expect(imported).not.toHaveBeenCalled();

  vi.stubGlobal("location", { host: "wary-mule-300.convex.site" });
  vi.stubEnv("PROD", false);
  startReports();
  window.dispatchEvent(new Event("load"));
  await vi.dynamicImportSettled();
  expect(imported).not.toHaveBeenCalled();

  vi.stubEnv("PROD", true);
  const build = document.createElement("meta");
  build.name = "build";
  build.content = "test-build";
  document.head.append(build);
  try {
    startReports();
    startReports();
    const early = new Error("early");
    reportError(early);
    // The same error from React and from the page waits once.
    reportError(early);
    // An error outside React, before Sentry has loaded, waits too, and so does a lost promise.
    const outside = new Error("outside");
    window.dispatchEvent(new ErrorEvent("error", { error: outside }));
    const lost = new Error("lost");
    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: lost }));
    // A cross-origin "Script error." carries no error, and takes no place in the queue.
    window.dispatchEvent(new ErrorEvent("error", { message: "Script error." }));
    await vi.dynamicImportSettled();
    expect(imported).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
    // The first waiting error makes Sentry throw; the others are still sent.
    captureException.mockImplementationOnce(() => {
      throw new Error("Sentry broke");
    });
    state.mockReturnValue("complete");
    window.dispatchEvent(new Event("load"));
    await vi.dynamicImportSettled();
    expect(init).toHaveBeenCalledTimes(1);
    expect(captureException.mock.calls).toEqual([[early], [outside], [lost]]);
    expect(init.mock.calls[0][0]).toMatchObject({
      dsn: expect.stringContaining("ingest.us.sentry.io/4512643684171776"),
      release: "test-build",
    });
    // The error from before Sentry loaded is sent once it has.
    expect(captureException).toHaveBeenCalledWith(early);
    expect(captureException).toHaveBeenCalledWith(outside);
    // Once Sentry has loaded, its own handlers catch these, so this page's listener is gone.
    captureException.mockClear();
    const seen = vi.fn();
    window.addEventListener("error", seen);
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("after") }));
    window.removeEventListener("error", seen);
    expect(seen).toHaveBeenCalledOnce();
    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: "after" }));
    expect(captureException).not.toHaveBeenCalled();
    const later = new Error("later");
    reportError(later);
    expect(captureException).toHaveBeenLastCalledWith(later);
    captureException.mockImplementationOnce(() => {
      throw new Error("Sentry broke");
    });
    expect(() => reportError(new Error("third"))).not.toThrow();
  } finally {
    build.remove();
  }
});

test("a reporter that cannot start lets the visit go on and keeps nothing", async () => {
  vi.resetModules();
  const fresh = await import("./report");
  vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
  vi.stubGlobal("location", { host: "wary-mule-300.convex.site" });
  vi.stubEnv("PROD", true);
  init.mockImplementationOnce(() => {
    throw new Error("blocked");
  });
  captureException.mockClear();
  fresh.reportError(new Error("waits"));
  fresh.startReports();
  fresh.reportError(new Error("waits too"));
  await vi.dynamicImportSettled();
  expect(init).toHaveBeenCalled();
  expect(captureException).not.toHaveBeenCalled();
  // Its listeners are gone: a page error now reaches only the page.
  const seen = vi.fn();
  window.addEventListener("error", seen);
  window.dispatchEvent(new ErrorEvent("error", { error: new Error("after") }));
  window.removeEventListener("error", seen);
  expect(seen).toHaveBeenCalledOnce();
  expect(captureException).not.toHaveBeenCalled();
});
