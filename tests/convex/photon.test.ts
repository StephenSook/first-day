import { createHmac, randomBytes } from "node:crypto";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import crons from "../../convex/crons";
import schema from "../../convex/schema";
import { KEEP_DAYS } from "../../convex/visits";
import { modules } from "./test.setup";

const keys = { token: "t".repeat(32), filmKey: "f".repeat(32) };
const other = { token: "b".repeat(32), filmKey: "c".repeat(32) };
const number = "(212) 555-0123";
const handle = "+12125550123";
const line = "+14045550100";
const words = "private words from the phone";
const project = "pho_prj_test";
const site = "https://first-day.test";
const assignments = `/v1/projects/${project}/platforms/imessage/assignments`;
const messages = `/v1/projects/${project}/messages`;
const signingKey = randomBytes(24);
const secret = `whsec_${signingKey.toString("base64")}`;
const hmacKey = "test-only";
const minute = 60_000;
type T = TestConvex<typeof schema>;

function assignment(id: string, phone: string) {
  const now = new Date().toISOString();
  return {
    id,
    handle: phone,
    assignedPhoneNumber: line,
    platform: "imessage",
    projectId: project,
    createdAt: now,
    updatedAt: now,
    optIn: { state: "pending" },
  };
}

const held = new Map<string, ReturnType<typeof assignment>>();
const calls: { method: string; path: string; body: unknown; key: string | null }[] = [];
const logs: unknown[] = [];
let sendFails = false;
let releaseFails = false;
let loseAnswer = false;

async function photon(input: RequestInfo | URL, init?: RequestInit) {
  const request = new Request(input, init);
  const path = new URL(request.url).pathname;
  const method = request.method;
  const key = request.headers.get("idempotency-key");
  const body = JSON.parse((await request.text()) || "null");
  calls.push({ method, path, body, key });
  if (path === assignments && method === "POST") {
    if ([...held.values()].some((a) => a.handle === body.handle))
      return Response.json({ code: "ASSIGNMENT_EXISTS", detail: handle }, { status: 409 });
    const seat = assignment(`asg_${held.size + 1}`, body.handle);
    held.set(seat.id, seat);
    if (loseAnswer) return Response.json({ detail: handle }, { status: 500 });
    return Response.json(seat, { status: 201 });
  }
  if (path === assignments && method === "GET")
    return Response.json({ assignments: [...held.values()] });
  if (path.startsWith(assignments + "/")) {
    const seat = held.get(path.slice(assignments.length + 1));
    if (seat && method === "GET") return Response.json(seat);
    if (seat && method === "DELETE") {
      if (releaseFails) return Response.json({ detail: handle }, { status: 500 });
      held.delete(seat.id);
      return Response.json({ ...seat, releasedAt: new Date().toISOString() });
    }
  }
  if (path === messages && method === "POST") {
    if (sendFails) return Response.json({ detail: handle + words }, { status: 500 });
    return Response.json(
      { id: "msg_out", status: "dispatched", platform: "imessage" },
      { status: 202 },
    );
  }
  return Response.json({ detail: handle }, { status: 404 });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("FD_TEXTING", "1");
  vi.stubEnv("PHOTON_PROJECT_ID", project);
  vi.stubEnv("PHOTON_API_KEY", "test-key");
  vi.stubEnv("FD_PHOTON_HMAC_KEY", hmacKey);
  vi.stubEnv("PHOTON_WEBHOOK_SECRET", secret);
  vi.stubEnv("CONVEX_SITE_URL", site);
  vi.stubGlobal("fetch", photon);
  held.clear();
  sendFails = releaseFails = loseAnswer = false;
  calls.length = logs.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, level).mockImplementation((...args) => {
      logs.push(args, args.map(String));
    });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  privateData(logs);
});

function privateData(value: unknown) {
  const text = JSON.stringify(value);
  for (const planted of [number, handle, "2125550123", words]) expect(text).not.toContain(planted);
}

async function visit(t: T, pair = keys, done = true) {
  await t.mutation(api.visits.open, pair);
  if (done)
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("visits")
        .withIndex("by_token", (q) => q.eq("token", pair.token))
        .unique();
      await ctx.db.patch("visits", row!._id, { phase: "done" });
    });
}

async function start(done = true) {
  const t = convexTest({ schema, modules });
  rateLimiterTest.register(t);
  await visit(t, keys, done);
  return t;
}

const ask = (t: Pick<T, "action">, phone = number) =>
  t.action(api.photonSeats.optIn, { ...keys, number: phone });
const seats = (t: T) => t.run((ctx) => ctx.db.query("photonSeats").collect());
const replies = () => calls.filter((c) => c.path === messages);
const releases = () => calls.filter((c) => c.method === "DELETE");
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function checkRows(t: T) {
  const tables = Object.keys(schema.tables) as (keyof typeof schema.tables)[];
  expect(tables).toContain("photonSeats");
  const rows = await t.run(async (ctx) => {
    const all: unknown[] = [];
    for (const table of tables) all.push(...(await ctx.db.query(table).collect()));
    const jobs = await ctx.db.system.query("_scheduled_functions").collect();
    return { all, jobs };
  });
  expect(rows.all.length).toBeGreaterThan(0);
  privateData(rows);
  return rows.jobs;
}

function delivery(fields = {}, type = "message.received") {
  const object = {
    id: "msg_in",
    platform: "imessage",
    projectId: project,
    status: "received",
    createdAt: new Date().toISOString(),
    sentBy: { id: "person", handle },
    receivedBy: { id: "agent", handle: line },
    space: { id: "space", kind: "direct" },
    content: { type: "text", text: words },
    ...fields,
  };
  const id = "evt_in";
  const body = JSON.stringify({ id, apiVersion: "2026-07-01", type, data: { object } });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", signingKey)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return {
    method: "POST",
    body,
    headers: {
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${signature}`,
    },
  };
}

const post = (t: T, request = delivery()) => t.fetch("/photon/webhook", request);

test("requires both keys from the same finished visit", async () => {
  const t = await start();
  await visit(t, other);
  for (const pair of [
    { ...keys, token: other.token },
    { ...keys, filmKey: other.filmKey },
  ])
    await expect(t.action(api.photonSeats.optIn, { ...pair, number })).rejects.toThrow(
      "Finish this visit",
    );
  expect(calls).toEqual([]);
  expect(await seats(t)).toEqual([]);
});

test("refuses an unfinished visit and invalid numbers before contacting Photon", async () => {
  const t = await start(false);
  await expect(ask(t)).rejects.toThrow("Finish this visit");
  await visit(t, other);
  for (const bad of ["123", "person@example.com", "+012345678901", "555 abc 0123"])
    await expect(t.action(api.photonSeats.optIn, { ...other, number: bad })).rejects.toThrow(
      "Please enter a phone number.",
    );
  expect(calls).toEqual([]);
  expect(await seats(t)).toEqual([]);
});

test.each([
  "FD_TEXTING",
  "PHOTON_PROJECT_ID",
  "PHOTON_API_KEY",
  "PHOTON_WEBHOOK_SECRET",
  "FD_PHOTON_HMAC_KEY",
])("fails closed without %s", async (name) => {
  const t = await start();
  expect(await t.query(api.photonSeats.status, {})).toEqual({ on: true });
  vi.stubEnv(name, undefined);
  expect(await t.query(api.photonSeats.status, {})).toEqual({ on: false });
  await expect(ask(t)).rejects.toThrow("Texting is off");
  expect(calls).toEqual([]);
});

test("only the exact switch value enables texting", async () => {
  const t = await start();
  for (const value of ["0", "true", "1 "]) {
    vi.stubEnv("FD_TEXTING", value);
    expect(await t.query(api.photonSeats.status, {})).toEqual({ on: false });
    await expect(ask(t)).rejects.toThrow("Texting is off");
  }
  expect(calls).toEqual([]);
});

test("a seat answers only its own visit: a repeat ask gets the line, another visit is refused", async () => {
  const t = await start();
  await visit(t, other);
  expect(await ask(t)).toBe(line);
  const [seat] = await seats(t);
  expect(seat).toEqual({
    _id: expect.any(String),
    _creationTime: expect.any(Number),
    handleKey: createHmac("sha256", hmacKey).update(handle).digest("hex"),
    assignmentId: "asg_1",
    filmKey: keys.filmKey,
    expiresAt: Math.floor(seat._creationTime) + 30 * minute,
  });
  vi.advanceTimersByTime(minute);
  // Another visit can neither take nor share a number that is waiting for a film.
  await expect(t.action(api.photonSeats.optIn, { ...other, number: handle })).rejects.toThrow(
    "Texting is busy",
  );
  expect(await ask(t, handle)).toBe(line);
  expect(await seats(t)).toEqual([seat]);
  expect(calls).toEqual([
    { method: "POST", path: assignments, key: seat._id, body: { handle } },
    { method: "GET", path: assignments + "/asg_1", key: null, body: null },
  ]);
  await checkRows(t);
});

test("recovers the matching assignment after a 409", async () => {
  const t = await start();
  held.set("another", assignment("another", "+14045550178"));
  held.set("mine", assignment("mine", handle));
  expect(await ask(t)).toBe(line);
  expect(await seats(t)).toMatchObject([{ assignmentId: "mine" }]);
  expect(replies()).toEqual([]);
  await checkRows(t);
});

test("allows five asks per caller group per hour across visits", async () => {
  const t = await start();
  await visit(t, other);
  const from = t.withRequestMetadata({ ip: "203.0.113.1" });
  for (let i = 0; i < 5; i++) expect(await ask(from)).toBe(line);
  await expect(from.action(api.photonSeats.optIn, { ...other, number })).rejects.toThrow("busy");
  expect(calls).toHaveLength(5);
  expect(await ask(t.withRequestMetadata({ ip: "203.0.113.2" }))).toBe(line);
});

test("allows sixty asks across the app per hour", async () => {
  const t = await start();
  const from = (i: number) => t.withRequestMetadata({ ip: `198.51.100.${i}` });
  for (let i = 1; i <= 60; i++) expect(await ask(from(i))).toBe(line);
  await expect(ask(from(61))).rejects.toThrow("busy");
  expect(calls).toHaveLength(60);
});

test("reserves at most twenty active seats across visits", async () => {
  const t = await start();
  await visit(t, other);
  for (let i = 0; i < 20; i++)
    await ask(t.withRequestMetadata({ ip: `203.0.113.${i}` }), `+4420712345${10 + i}`);
  await expect(t.action(api.photonSeats.optIn, { ...other, number })).rejects.toThrow("busy");
  await expect(ask(t, "+442071234510")).rejects.toThrow("busy");
  expect(await seats(t)).toHaveLength(20);
  expect(held.size).toBe(20);
  expect(calls).toHaveLength(20);
});

async function ready() {
  const t = await start();
  expect(await ask(t)).toBe(line);
  vi.advanceTimersByTime(1000);
  return t;
}

test("verifies the exact body before honoring even STOP", async () => {
  const t = await ready();
  const real = delivery();
  const forged = { ...real, body: real.body.replace(words, "STOP") };
  expect((await post(t, forged)).status).toBe(401);
  expect((await post(t, { ...real, body: "{" })).status).toBe(401);
  expect(await seats(t)).toHaveLength(1);
  expect(calls).toHaveLength(1);
});

test("ignores other events, strangers, our own line, groups and receipts", async () => {
  const t = await ready();
  for (const request of [
    delivery({}, "message.delivered"),
    delivery({ sentBy: { id: "stranger", handle: "+12125550111" } }),
    delivery({ sentBy: { id: "agent", handle } }),
    delivery({ space: { id: "space", kind: "group" } }),
    delivery({ content: { type: "space.typing.update" } }),
    delivery({ platform: "sms" }),
    delivery({ projectId: "another" }),
  ])
    expect((await post(t, request)).status).toBe(200);
  expect(calls).toHaveLength(1);
  expect(await seats(t)).toHaveLength(1);
  await checkRows(t);
});

test("replies once in the incoming space and releases on redelivery without keeping the words", async () => {
  const t = await ready();
  const request = delivery();
  expect(replies()).toEqual([]);
  expect((await post(t, request)).status).toBe(200);
  expect(await seats(t)).toEqual([]);
  const jobs = await checkRows(t);
  expect(jobs.map((j) => j.args)).toEqual([[{ assignmentId: "asg_1" }]]);
  expect((await post(t, request)).status).toBe(200);
  await settle(t);
  expect(replies()).toEqual([
    {
      path: messages,
      method: "POST",
      key: "reply-msg_in",
      body: {
        spaceId: "space",
        senderId: "agent",
        content: {
          type: "text",
          format: "plain",
          text: `Here is the film from First Day: ${site}/film#${keys.filmKey}`,
        },
      },
    },
  ]);
  expect(releases()).toHaveLength(1);
  expect(held.size).toBe(0);
  privateData(calls.slice(1));
  await checkRows(t);
});

test("a failed send exposes no details and retries with the same message key", async () => {
  const t = await ready();
  const request = delivery();
  sendFails = true;
  const failed = await post(t, request);
  expect(failed.status).toBe(500);
  privateData(await failed.text());
  await checkRows(t);
  sendFails = false;
  expect((await post(t, request)).status).toBe(200);
  await settle(t);
  expect(replies().map((r) => r.key)).toEqual(["reply-msg_in", "reply-msg_in"]);
  expect(held.size).toBe(0);
});

test.each(["1", "0"])("STOP releases without replying with FD_TEXTING=%s", async (value) => {
  const t = await ready();
  vi.stubEnv("FD_TEXTING", value);
  if (value === "0") {
    expect((await post(t)).status).toBe(200);
    expect(await seats(t)).toHaveLength(1);
  }
  const request = delivery({ content: { type: "text", text: "  sT oP  " } });
  expect((await post(t, request)).status).toBe(200);
  expect(await seats(t)).toEqual([]);
  await checkRows(t);
  await settle(t);
  expect(replies()).toEqual([]);
  expect(releases()).toHaveLength(1);
  expect(held.size).toBe(0);
});

test("the cron releases expired seats even with texting off", async () => {
  expect(Object.values(crons.crons)).toContainEqual({
    name: "photonSeats:sweep",
    args: [{}],
    schedule: { type: "interval", minutes: 10 },
  });
  const t = await ready();
  vi.advanceTimersByTime(29 * minute);
  await t.mutation(internal.photonSeats.sweep, {});
  expect(await seats(t)).toHaveLength(1);
  vi.advanceTimersByTime(minute);
  expect((await post(t)).status).toBe(200);
  expect(replies()).toEqual([]);
  vi.stubEnv("FD_TEXTING", "0");
  await t.mutation(internal.photonSeats.sweep, {});
  expect(await seats(t)).toEqual([]);
  await settle(t);
  expect(held.size).toBe(0);
  expect(releases()).toHaveLength(1);
});

test.each(["erase", "daily sweep"])("%s releases all and only this visit's seats", async (how) => {
  const t = await ready();
  await ask(t, "+12125550124");
  await visit(t, other);
  await t.action(api.photonSeats.optIn, { ...other, number: "+12125550125" });
  if (how === "erase") await t.mutation(api.visits.erase, { token: keys.token });
  else {
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("visits")
        .withIndex("by_token", (q) => q.eq("token", keys.token))
        .unique();
      await ctx.db.patch("visits", row!._id, {
        touchedAt: Date.now() - (KEEP_DAYS + 1) * 86400000,
      });
    });
    expect(await t.mutation(internal.visits.sweep, {})).toBe(1);
  }
  expect(await seats(t)).toMatchObject([{ filmKey: other.filmKey }]);
  await checkRows(t);
  await settle(t);
  expect([...held.keys()]).toEqual(["asg_3"]);
  expect(releases()).toHaveLength(2);
  expect(replies()).toEqual([]);
});

test("retries a failed release with only the assignment id and attempt", async () => {
  const t = await ready();
  releaseFails = true;
  await t.mutation(api.visits.erase, { token: keys.token });
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
  expect(held.size).toBe(1);
  expect(releases()).toHaveLength(1);
  await checkRows(t);
  releaseFails = false;
  await settle(t);
  expect(held.size).toBe(0);
  expect(releases()).toHaveLength(2);
});

test("an expired seat can be claimed again before the sweep without losing the line", async () => {
  const t = await ready();
  const old = delivery();
  await visit(t, other);
  vi.advanceTimersByTime(30 * minute);
  expect(await t.action(api.photonSeats.optIn, { ...other, number })).toBe(line);
  await settle(t);
  expect(held.size).toBe(1);
  expect(await seats(t)).toMatchObject([{ filmKey: other.filmKey }]);
  const earlier = JSON.parse(old.body).data.object;
  expect((await post(t, delivery(earlier))).status).toBe(200);
  expect(replies()).toEqual([]);
});

test("a delayed release skips a seat claimed again after the sweep", async () => {
  const t = await ready();
  vi.advanceTimersByTime(30 * minute);
  await t.mutation(internal.photonSeats.sweep, {});
  expect(await ask(t)).toBe(line);
  await settle(t);
  expect(held.size).toBe(1);
  expect(releases()).toEqual([]);
});

test("the sweep finds the assignment even when Photon lost the create response", async () => {
  const t = await start();
  loseAnswer = true;
  await expect(ask(t)).rejects.toThrow("busy");
  expect(held.size).toBe(1);
  await checkRows(t);
  vi.advanceTimersByTime(31 * minute);
  await t.mutation(internal.photonSeats.sweep, {});
  await checkRows(t);
  await settle(t);
  expect(held.size).toBe(0);
  expect(replies()).toEqual([]);
});

test("a seat already gone at Photon frees its place for a fresh ask", async () => {
  const t = await ready();
  held.clear();
  await expect(ask(t)).rejects.toThrow("busy");
  expect(await seats(t)).toEqual([]);
  expect(await ask(t)).toBe(line);
  expect(replies()).toEqual([]);
});
