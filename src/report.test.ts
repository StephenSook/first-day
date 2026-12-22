import { afterEach, expect, test, vi } from "vitest";
import { reportError, scrub, scrubBreadcrumb, scrubText, scrubUrl, startReports } from "./report";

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

test("messages lose every key, in either case", () => {
  expect(scrubText(`could not open ${token}.${filmKey}`)).toBe("could not open [key].[key]");
});

test("reports keep the error and the path without changing the original event", () => {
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
    message: `failed ${token}`,
    exception: { values: [{ type: "Error", value: filmKey }, { value: `visit ${token}` }] },
    breadcrumbs: [
      { category: "navigation", data: { from: join, to: film } },
      { message: `load ${filmKey}`, data: { url: "/made?x=1", status_code: 500 } },
      { category: "console", message: "private note" },
    ],
  };
  const original = structuredClone(event);
  expect(scrub(event)).toEqual({
    request: { url: "/film" },
    message: "failed [key]",
    exception: { values: [{ type: "Error", value: "[key]" }, { value: "visit [key]" }] },
    breadcrumbs: [
      { category: "navigation", data: { from: "/", to: "/film" } },
      { message: "load [key]", data: { url: "/made", status_code: 500 } },
    ],
  });
  expect(event).toEqual(original);
});

test("stack frames can carry the same page address as the request", () => {
  const frames = [{ filename: film, abs_path: join, lineno: 23 }];
  const values = [{ stacktrace: { frames } }];
  const clean = scrub({ type: undefined, exception: { values } });
  expect(clean.exception?.values?.[0].stacktrace?.frames).toEqual([
    { filename: "/film", abs_path: "/", lineno: 23 },
  ]);
  expect(frames[0].filename).toBe(film);
});

test("console breadcrumbs are dropped before they can hold anyone's words", () => {
  expect(scrubBreadcrumb({ category: "console", message: "private note" })).toBeNull();
});

test("only the live production page imports Sentry, after load", async () => {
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
    const error = new Error("test");
    reportError(error);
    await vi.dynamicImportSettled();
    expect(imported).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("load"));
    await vi.dynamicImportSettled();
    expect(init).toHaveBeenCalledWith({
      dsn: expect.stringContaining("ingest.us.sentry.io/4512643684171776"),
      release: build.content,
      environment: "production",
      integrations: expect.any(Function),
      sendDefaultPii: false,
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
    });
    const handlers = { name: "GlobalHandlers" };
    expect(init.mock.calls[0][0].integrations([handlers, { name: "BrowserSession" }])).toEqual([
      handlers,
    ]);
    reportError(error);
    expect(captureException).toHaveBeenCalledWith(error);
  } finally {
    build.remove();
  }
});
