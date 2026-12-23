import { createHmac, randomBytes } from "node:crypto";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import * as caller from "../../convex/caller";
import { messageTime } from "../../convex/texting/photonSeats";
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
    assignedPhoneNumber: assignedTo,
    platform: "imessage",
    projectId: project,
    createdAt: now,
    updatedAt: now,
    optIn: { state: "pending" },
  };
}

// Captured before the fake timers go in, so it always waits one real event-loop turn.
const realImmediate = globalThis.setImmediate;
const realTurn = () => new Promise<void>((resolve) => realImmediate(() => resolve()));

const held = new Map<string, ReturnType<typeof assignment>>();
const calls: { method: string; path: string; body: unknown; key: string | null }[] = [];
const logs: unknown[] = [];
let sendFails = false;
let sendAnswer: "refused" | "failed" | undefined;
let assignedTo = line;
let releaseFails = false;
let loseAnswer = false;
let listStatus = 200;
let getStatus = 200;
let createStatus = 201;
let beforeDelete: (() => Promise<void>) | undefined;
let beforeCreateAnswer: (() => Promise<void>) | undefined;
const pages: string[] = [];
const reported: string[] = [];

async function photon(input: RequestInfo | URL, init?: RequestInit) {
  const request = new Request(input, init);
  const { pathname: path, searchParams } = new URL(request.url);
  privateData(request.url);
  if (request.url.includes("sentry.io")) {
    reported.push(await request.text());
    return new Response("{}");
  }
  const method = request.method;
  const key = request.headers.get("idempotency-key");
  const body = JSON.parse((await request.text()) || "null");
  calls.push({ method, path, body, key });
  if (path === assignments && method === "POST") {
    if (createStatus !== 201) return Response.json({ detail: handle }, { status: createStatus });
    if ([...held.values()].some((a) => a.handle === body.handle))
      return Response.json({ code: "ASSIGNMENT_EXISTS", detail: handle }, { status: 409 });
    const seat = assignment(`asg_${held.size + 1}`, body.handle);
    held.set(seat.id, seat);
    await beforeCreateAnswer?.();
    if (loseAnswer) return Response.json({ detail: handle }, { status: 500 });
    return Response.json(seat, { status: 201 });
  }
  if (path === assignments && method === "GET") {
    if (listStatus !== 200) return Response.json({ detail: handle }, { status: listStatus });
    const size = Number(searchParams.get("pageSize") ?? 10);
    const token = searchParams.get("pageToken") ?? "";
    pages.push(token);
    const start = token ? Number(token.slice("next_".length)) : 0;
    const end = start + size;
    return Response.json({
      assignments: [...held.values()].slice(start, end),
      nextPageToken: end < held.size ? "next_" + end : undefined,
    });
  }
  if (path.startsWith(assignments + "/")) {
    const seat = held.get(path.slice(assignments.length + 1));
    if (seat && method === "GET")
      return getStatus === 200
        ? Response.json(seat)
        : Response.json({ detail: handle }, { status: getStatus });
    if (seat && method === "DELETE") {
      await beforeDelete?.();
      if (releaseFails) return Response.json({ detail: handle }, { status: 500 });
      held.delete(seat.id);
      return Response.json({ ...seat, releasedAt: new Date().toISOString() });
    }
  }
  if (path === messages && method === "POST") {
    if (sendFails) return Response.json({ detail: handle + words }, { status: 500 });
    if (sendAnswer === "refused") return Response.json({ detail: handle + words }, { status: 403 });
    if (sendAnswer === "failed")
      return Response.json(
        { id: "msg_out", status: "failed", platform: "imessage" },
        { status: 202 },
      );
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
  pages.length = reported.length = 0;
  beforeDelete = beforeCreateAnswer = undefined;
  listStatus = getStatus = 200;
  createStatus = 201;
  sendFails = releaseFails = loseAnswer = false;
  sendAnswer = undefined;
  assignedTo = line;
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
  t.action(api.texting.photonSeats.optIn, { ...keys, number: phone });
const seats = (t: T) => t.run((ctx) => ctx.db.query("photonSeats").collect());
const pending = (t: T) => t.run((ctx) => ctx.db.query("photonReleases").collect());
const sweep = async (t: T) => {
  await t.mutation(internal.texting.photonSeats.sweep, {});
  await settle(t);
};
const replies = () => calls.filter((c) => c.path === messages);
const releases = () => calls.filter((c) => c.method === "DELETE");
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
// Let every seat run out (a sent seat keeps the line until then) and sweep.
const expire = async (t: T) => {
  vi.advanceTimersByTime(31 * minute);
  await sweep(t);
};
const handleKeyOf = createHmac("sha256", hmacKey).update(handle).digest("hex");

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

function delivery(fields = {}, type = "message.received", signedAt = Date.now()) {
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
  const timestamp = String(Math.floor(signedAt / 1000));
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

const text = (value: string) => ({ type: "text", text: value });
const coded = async (t: T, id = "msg_in") =>
  delivery({ id, content: text(words + " (" + (await seats(t))[0].code + ").") });
const post = (t: T, request = delivery()) => t.fetch("/photon/webhook", request);

test("requires both keys from the same finished visit", async () => {
  const t = await start();
  await visit(t, other);
  for (const pair of [
    { ...keys, token: other.token },
    { ...keys, filmKey: other.filmKey },
  ])
    await expect(t.action(api.texting.photonSeats.optIn, { ...pair, number })).rejects.toThrow(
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
    await expect(
      t.action(api.texting.photonSeats.optIn, { ...other, number: bad }),
    ).rejects.toThrow("Please enter a phone number.");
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
  expect(await t.query(api.texting.photonSeats.status, {})).toEqual({ on: true });
  vi.stubEnv(name, undefined);
  expect(await t.query(api.texting.photonSeats.status, {})).toEqual({ on: false });
  await expect(ask(t)).rejects.toThrow("Texting is off");
  expect(calls).toEqual([]);
});

test("only the exact switch value enables texting", async () => {
  const t = await start();
  for (const value of ["0", "true", "1 "]) {
    vi.stubEnv("FD_TEXTING", value);
    expect(await t.query(api.texting.photonSeats.status, {})).toEqual({ on: false });
    await expect(ask(t)).rejects.toThrow("Texting is off");
  }
  expect(calls).toEqual([]);
});

test("a repeat ask returns the same code and line without changing the seat", async () => {
  const t = await start();
  const first = await ask(t);
  expect(first).toEqual({ line, code: expect.stringMatching(/^\d{4}$/), minutes: 30 });
  const [seat] = await seats(t);
  expect(seat).toEqual({
    _id: expect.any(String),
    _creationTime: expect.any(Number),
    handleKey: createHmac("sha256", hmacKey).update(handle).digest("hex"),
    assignmentId: "asg_1",
    code: first.code,
    boundAt: Math.floor(seat._creationTime),
    filmKey: keys.filmKey,
    confirmed: true,
    expiresAt: Math.floor(seat._creationTime) + 30 * minute,
  });
  vi.advanceTimersByTime(minute);
  // Same code, and the screen says how long it has left.
  expect(await ask(t, handle)).toEqual({ ...first, minutes: 29 });

  expect(await seats(t)).toEqual([seat]);
  expect(calls).toEqual([
    { method: "POST", path: assignments, key: seat._id, body: { handle } },
    { method: "GET", path: assignments + "/asg_1", key: null, body: null },
  ]);
  await checkRows(t);
});

test("a repeat ask with under a minute left gets a new code, never a promise of a minute", async () => {
  const t = await start();
  const first = await ask(t);
  vi.advanceTimersByTime(29 * minute + 40_000);
  const again = await ask(t, handle);
  // Twenty seconds would read as "within 1 minute" and run out before a text could arrive.
  expect(again).toEqual({ line, code: expect.stringMatching(/^\d{4}$/), minutes: 30 });
  expect(again.code).not.toBe(first.code);
  // The old code is retired at once and the line stays held: only the new code is open.
  const held = await seats(t);
  expect(held.map((s) => [s.code, s.assignmentId])).toEqual([[again.code, "asg_1"]]);
  expect(await pending(t)).toEqual([]);
  // One text with both codes sends the film once, a redelivery sends nothing more, and a thank-you
  // after the film gets silence.
  vi.advanceTimersByTime(1000);
  const both = delivery({ id: "msg_both", content: text(`${first.code} ${again.code}`) });
  await post(t, both);
  expect(replies()).toHaveLength(1);
  vi.advanceTimersByTime(2 * minute + 1000);
  await sweep(t);
  await post(t, both);
  await post(t, delivery({ id: "msg_thanks", content: text("thank you!") }));
  expect(replies()).toHaveLength(1);
  await checkRows(t);
});

test("a failed lookup on a last-minute ask keeps the line, and asking again gives the new code", async () => {
  const t = await start();
  await ask(t);
  vi.advanceTimersByTime(29 * minute + 40_000);
  getStatus = 500;
  await expect(ask(t, handle)).rejects.toThrow();
  // The line this handle already confirmed is still held for the new code, and nothing is released.
  const [seat, ...more] = await seats(t);
  expect(more).toEqual([]);
  expect(seat).toMatchObject({ assignmentId: "asg_1", confirmed: true });
  expect(await pending(t)).toEqual([]);
  getStatus = 200;
  vi.advanceTimersByTime(1000);
  expect(await ask(t, handle)).toEqual({ line, code: seat.code, minutes: 29 });
  await checkRows(t);
});

function firstPage() {
  for (let i = 0; i < 100; i++) {
    const id = "other_" + i;
    held.set(id, assignment(id, "+140455501" + String(i).padStart(2, "0")));
  }
}

test("recovers a 409 on the second page of assignments", async () => {
  const t = await start();
  firstPage();
  held.set("mine", assignment("mine", handle));
  expect(await ask(t)).toMatchObject({ line });
  expect(held.size).toBe(101);
  expect(pages).toEqual(["", "next_100"]);
  expect(await seats(t)).toMatchObject([{ assignmentId: "mine" }]);
  expect(replies()).toEqual([]);
  await checkRows(t);
});

test("allows five asks per caller group per hour across visits", async () => {
  const t = await start();
  await visit(t, other);
  const group = vi.spyOn(caller, "callerGroup");
  const from = t.withRequestMetadata({ ip: "203.0.113.1" });
  for (let i = 0; i < 5; i++) expect(await ask(from)).toMatchObject({ line });
  await expect(from.action(api.texting.photonSeats.optIn, { ...other, number })).rejects.toThrow(
    "busy",
  );
  expect(calls).toHaveLength(5);
  expect(group).toHaveBeenCalledTimes(6);
  for (const [ctx] of group.mock.calls) {
    expect(ctx).toHaveProperty("runAction");
    expect(ctx).not.toHaveProperty("db");
  }
  vi.advanceTimersByTime(12 * minute - 1000);
  await expect(ask(from)).rejects.toThrow("busy");
  vi.advanceTimersByTime(2000);
  await ask(from);
  await expect(ask(from)).rejects.toThrow("busy");
  expect(calls).toHaveLength(6);
  expect(await ask(t.withRequestMetadata({ ip: "203.0.113.2" }))).toMatchObject({ line });
});

test("allows sixty asks across the app per hour", async () => {
  const t = await start();
  const from = (i: number) => t.withRequestMetadata({ ip: `198.51.100.${i}` });
  for (let i = 1; i <= 60; i++) expect(await ask(from(i))).toMatchObject({ line });
  await expect(ask(from(61))).rejects.toThrow("busy");
  expect(calls).toHaveLength(60);
  vi.advanceTimersByTime(minute - 1000);
  await expect(ask(from(62))).rejects.toThrow("busy");
  vi.advanceTimersByTime(2000);
  await ask(from(62));
  await expect(ask(from(63))).rejects.toThrow("busy");
  expect(calls).toHaveLength(61);
});

test("reserves at most twenty active seats across visits", async () => {
  const t = await start();
  await visit(t, other);
  for (let i = 0; i < 20; i++)
    await ask(t.withRequestMetadata({ ip: `203.0.113.${i}` }), `+4420712345${10 + i}`);
  await expect(t.action(api.texting.photonSeats.optIn, { ...other, number })).rejects.toThrow(
    "busy",
  );
  expect(await ask(t, "+442071234510")).toMatchObject({ line });
  expect(await seats(t)).toHaveLength(20);
  expect(held.size).toBe(20);
  expect(calls).toHaveLength(21);
});

async function ready() {
  const t = await start();
  expect(await ask(t)).toMatchObject({ line });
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

test("replies once in the incoming space, holds the line until the seat ends, keeps no words", async () => {
  const t = await ready();
  const request = await coded(t);
  const [{ _id: seatId }] = await seats(t);
  expect(replies()).toEqual([]);
  expect((await post(t, request)).status).toBe(200);
  expect(await seats(t)).toMatchObject([{ replyId: "msg_in", sent: true }]);
  expect(await pending(t)).toEqual([]);
  expect(await checkRows(t)).toEqual([]);
  expect((await post(t, request)).status).toBe(200);
  await settle(t);
  expect(releases()).toEqual([]);
  await expire(t);
  expect(replies()).toEqual([
    {
      path: messages,
      method: "POST",
      key: `reply-msg_in-${seatId}`,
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
  const request = await coded(t);
  sendFails = true;
  const failed = await post(t, request);
  expect(failed.status).toBe(500);
  privateData(await failed.text());
  await checkRows(t);
  sendFails = false;
  expect(await seats(t)).toMatchObject([{ replyId: "msg_in" }]);
  expect((await post(t, await coded(t, "msg_different"))).status).toBe(200);
  expect(replies()).toHaveLength(1);
  expect(await seats(t)).toHaveLength(1);
  expect((await post(t, request)).status).toBe(200);
  await expire(t);
  const [first, second] = replies().map((r) => r.key);
  expect(first).toMatch(/^reply-msg_in-/);
  expect(second).toBe(first);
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
    name: "texting/photonSeats:sweep",
    args: [{}],
    schedule: { type: "interval", minutes: 10 },
  });
  const t = await ready();
  vi.advanceTimersByTime(29 * minute);
  await t.mutation(internal.texting.photonSeats.sweep, {});
  expect(await seats(t)).toHaveLength(1);
  vi.advanceTimersByTime(minute);
  expect((await post(t)).status).toBe(200);
  expect(replies()).toEqual([]);
  vi.stubEnv("FD_TEXTING", "0");
  await t.mutation(internal.texting.photonSeats.sweep, {});
  expect(await seats(t)).toEqual([]);
  await settle(t);
  expect(held.size).toBe(0);
  expect(releases()).toHaveLength(1);
});

test.each(["erase", "daily sweep"])("%s releases all and only this visit's seats", async (how) => {
  const t = await ready();
  await ask(t, "+12125550124");
  await visit(t, other);
  await t.action(api.texting.photonSeats.optIn, { ...other, number: "+12125550125" });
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

test("the cron keeps failed releases beyond three retries with growing delays", async () => {
  const t = await ready();
  releaseFails = true;
  await post(t, delivery({ content: text("STOP") }));
  await settle(t);
  expect(await seats(t)).toEqual([]);
  expect(releases()).toHaveLength(1);
  let tries = 1;
  for (const delay of [10, 20, 40, 80, 160]) {
    const [job] = await pending(t);
    expect(job.assignmentId).toBe("asg_1");
    expect(job.delay).toBe(2 * delay * minute);
    expect(job.nextAttempt - Date.now()).toBeCloseTo(delay * minute, -1);
    await expect(ask(t)).rejects.toThrow("busy");
    vi.advanceTimersByTime(job.nextAttempt - Date.now() - 1000);
    await sweep(t);
    expect(releases()).toHaveLength(tries);
    vi.advanceTimersByTime(1000);
    releaseFails = delay !== 160;
    await sweep(t);
    expect(releases()).toHaveLength(++tries);
    await checkRows(t);
  }
  expect(held.size).toBe(0);
  expect(await pending(t)).toEqual([]);
  expect(await ask(t)).toMatchObject({ line });
});

test("an expired seat can be claimed again before the sweep without losing the line", async () => {
  const t = await ready();
  const old = delivery();
  await visit(t, other);
  vi.advanceTimersByTime(30 * minute);
  expect(await t.action(api.texting.photonSeats.optIn, { ...other, number })).toMatchObject({
    line,
  });
  await settle(t);
  expect(held.size).toBe(1);
  expect(await seats(t)).toMatchObject([{ filmKey: other.filmKey }]);
  const earlier = JSON.parse(old.body).data.object;
  expect((await post(t, delivery(earlier))).status).toBe(200);
  expect(replies()).toEqual([]);
});

test("refuses a fresh ask both before and during DELETE", async () => {
  const t = await ready();
  vi.advanceTimersByTime(30 * minute);
  await t.mutation(internal.texting.photonSeats.sweep, {});
  await expect(ask(t)).rejects.toThrow("busy");
  let during;
  beforeDelete = async () => {
    during = await ask(t).catch((error: Error) => error.message);
  };
  await settle(t);
  expect(during).toContain("busy");
  expect(calls.map((c) => c.method)).toEqual(["POST", "DELETE"]);
  expect(held.size).toBe(0);
  expect(await ask(t)).toMatchObject({ line });
});

test("finds a lost create response past the first page during release", async () => {
  const t = await start();
  firstPage();
  loseAnswer = true;
  await expect(ask(t)).rejects.toThrow("busy");
  expect(held.size).toBe(101);
  await checkRows(t);
  await settle(t);
  // Without an id the lookup waits, so a slow create can finish first.
  expect(pages).toEqual([]);
  const [waiting] = await pending(t);
  expect(waiting.nextAttempt - Date.now()).toBeGreaterThan(10 * minute - 1000);
  vi.advanceTimersByTime(10 * minute + 1000);
  await sweep(t);
  expect(pages).toEqual(["", "next_100"]);
  expect(held.size).toBe(100);
  expect(held.has("asg_101")).toBe(false);
  expect(await pending(t)).toEqual([]);
  expect(replies()).toEqual([]);
});

test("a seat already gone at Photon frees its place for a fresh ask", async () => {
  const t = await ready();
  held.clear();
  await expect(ask(t)).rejects.toThrow("busy");
  expect(await seats(t)).toEqual([]);
  expect(await pending(t)).toHaveLength(1);
  await settle(t);
  expect(releases()).toHaveLength(1);
  expect(await pending(t)).toEqual([]);
  expect(await ask(t)).toMatchObject({ line });
  expect(replies()).toEqual([]);
});

test("three visits can share a number and only the first exact code selects the film", async () => {
  const t = await start();
  const third = { token: "a".repeat(32), filmKey: "d".repeat(32) };
  const fourth = { token: "e".repeat(32), filmKey: "g".repeat(32) };
  for (const pair of [other, third, fourth]) await visit(t, pair);
  const first = await ask(t);
  const second = await t.action(api.texting.photonSeats.optIn, { ...other, number });
  const last = await t.action(api.texting.photonSeats.optIn, { ...third, number });
  expect(new Set([first.code, second.code, last.code]).size).toBe(3);
  for (const result of [first, second, last]) {
    expect(result.line).toBe(line);
    expect(result.code).toMatch(/^\d{4}$/);
  }
  await expect(t.action(api.texting.photonSeats.optIn, { ...fourth, number })).rejects.toThrow(
    "busy",
  );
  expect(calls.map((c) => c.method)).toEqual(["POST", "GET", "GET"]);
  expect(await ask(t)).toEqual(first);
  expect(await seats(t)).toHaveLength(3);
  vi.advanceTimersByTime(1000);
  const request = delivery({
    content: text(words + " 7" + first.code + " (" + second.code + "), " + first.code),
  });
  await post(t, request);
  expect(replies()).toMatchObject([
    {
      body: { content: { text: `Here is the film from First Day: ${site}/film#${other.filmKey}` } },
    },
  ]);
  expect(await seats(t)).toMatchObject([
    { code: first.code },
    { code: second.code, sent: true },
    { code: last.code },
  ]);
  await t.mutation(api.visits.erase, { token: keys.token });
  await settle(t);
  expect(releases()).toEqual([]);
  expect(await seats(t)).toMatchObject([{ code: second.code }, { code: last.code }]);
  await post(t, delivery({ id: "msg_last", content: text(last.code) }));
  await settle(t);
  expect(replies()[1].body).toMatchObject({
    content: { text: expect.stringContaining(third.filmKey) },
  });
  expect(releases()).toEqual([]);
  await expire(t);
  expect(releases()).toHaveLength(1);
  privateData(calls.slice(1));
  await checkRows(t);
});

test.each(["wrong", "missing"])(
  "a %s code gets only one plain reminder per number per hour",
  async (which) => {
    const t = await ready();
    const [seat] = await seats(t);
    const wrong = seat.code === "0000" ? "0001" : "0000";
    const value = which === "wrong" ? wrong + " " + wrong : words + " 1" + seat.code + "5";
    await post(t, delivery({ content: text(value) }));
    const hint = {
      body: { content: { text: "Please send the 4-digit code from the First Day screen." } },
    };
    expect(replies()).toMatchObject([hint]);
    await post(t, delivery({ id: "msg_more" }));
    expect(await seats(t)).toEqual([seat]);
    await post(t, await coded(t, "msg_right"));
    await settle(t);
    expect(replies()).toHaveLength(2);
    await post(t, delivery({ id: "msg_none" }));
    expect(replies()).toHaveLength(2);
    // STOP after the film frees the line at once, and with it the reminder limit, the last row
    // keyed by the number.
    await post(t, delivery({ id: "msg_stop", content: text("STOP") }));
    await settle(t);
    expect(releases()).toHaveLength(1);
    await ask(t);
    await post(t, delivery({ id: "msg_new" }));
    expect(replies()).toHaveLength(3);
    expect(replies()[2]).toMatchObject(hint);
    await post(t, delivery({ id: "msg_hour" }));
    expect(replies()).toHaveLength(3);
    await checkRows(t);
  },
);

test("STOP clears all seats with texting off and no configured project, then releases when restored", async () => {
  const t = await ready();
  await visit(t, other);
  await t.action(api.texting.photonSeats.optIn, { ...other, number });
  vi.stubEnv("PHOTON_PROJECT_ID", undefined);
  await post(t, await coded(t));
  expect(await seats(t)).toHaveLength(2);
  vi.stubEnv("FD_TEXTING", "0");
  await post(t, delivery({ content: text(" s T O p ") }));
  expect(await seats(t)).toEqual([]);
  await settle(t);
  expect(await pending(t)).toHaveLength(1);
  expect(replies()).toEqual([]);
  vi.stubEnv("PHOTON_PROJECT_ID", project);
  vi.advanceTimersByTime(10 * minute + 1000);
  await sweep(t);
  expect(releases()).toHaveLength(1);
  expect(held.size).toBe(0);
});

test("requires a matching project even for STOP when configured, and direct space for replies", async () => {
  const t = await ready();
  for (const projectId of [undefined, "foreign"]) {
    await post(t, delivery({ projectId, content: text("STOP") }));
    await post(t, delivery({ projectId }));
  }
  await post(
    t,
    delivery({ space: { id: "space" }, content: { type: "group", parts: [text(words)] } }),
  );
  expect(replies()).toEqual([]);
  expect(await seats(t)).toHaveLength(1);
  await post(t, delivery({ space: { id: "space", kind: "direct" } }));
  expect(replies()).toHaveLength(1);
});

test.each([undefined, "not-a-date"])(
  "uses signed seconds when createdAt is %s",
  async (createdAt) => {
    const t = await ready();
    const fields = { createdAt, content: text((await seats(t))[0].code!) };
    const old = Date.now() - minute;
    for (const content of [fields.content, text("STOP")]) {
      const request = delivery({ createdAt, content }, "message.received", old);
      expect((await post(t, request)).status).toBe(200);
    }
    expect(replies()).toEqual([]);
    expect(await seats(t)).toHaveLength(1);
    expect((await post(t, delivery(fields))).status).toBe(200);
    expect(replies()[0].body).toMatchObject({
      content: { text: expect.stringContaining(keys.filmKey) },
    });
    await settle(t);
  },
);

test("an unknown time permits only STOP after verification", async () => {
  const t = await ready();
  expect(messageTime(undefined, null)).toBeUndefined();
  expect(messageTime("bad", "bad")).toBeUndefined();
  const [{ handleKey, code }] = await seats(t);
  expect(
    await t.mutation(internal.texting.photonSeats.receive, {
      handleKey,
      codes: [code!],
      stop: false,
      messageId: "no_time",
    }),
  ).toBeNull();
  expect(await seats(t)).toHaveLength(1);
  await t.mutation(internal.texting.photonSeats.receive, { handleKey, stop: true });
  expect(await seats(t)).toEqual([]);
  await settle(t);
  expect(held.size).toBe(0);
});

test("an old STOP signed again today cannot erase a newly bound assignment", async () => {
  const t = await ready();
  const createdAt = new Date().toISOString();
  await post(t, delivery({ content: text("STOP") }));
  await settle(t);
  vi.advanceTimersByTime(minute);
  await ask(t);
  const [current] = await seats(t);
  await post(t, delivery({ createdAt, content: text("STOP") }));
  await post(t, delivery({ createdAt, content: text(current.code!) }));
  expect(await seats(t)).toEqual([current]);
  expect(replies()).toEqual([]);
  await post(t, delivery({ content: text("STOP") }));
  await settle(t);
  expect(releases()).toHaveLength(2);
});

test.each([403, 404])(
  "a 409 followed by a list %i keeps a release until lookup succeeds",
  async (status) => {
    const t = await start();
    held.set("mine", assignment("mine", handle));
    listStatus = status;
    await expect(ask(t)).rejects.toThrow("busy");
    await settle(t);
    expect(calls.map((c) => c.method)).toEqual(["POST", "GET"]);
    expect(await pending(t)).toMatchObject([
      { handleKey: createHmac("sha256", hmacKey).update(handle).digest("hex") },
    ]);
    await expect(ask(t)).rejects.toThrow("busy");
    await checkRows(t);
    listStatus = 200;
    vi.advanceTimersByTime(10 * minute + 1000);
    await sweep(t);
    expect(releases()).toMatchObject([{ path: assignments + "/mine" }]);
    expect(await pending(t)).toEqual([]);
    expect(held.size).toBe(0);
  },
);

test("a 409 with no visible match queues a second lookup, a direct 400 does not", async () => {
  const t = await start();
  createStatus = 400;
  await expect(ask(t)).rejects.toThrow("busy");
  expect(await seats(t)).toEqual([]);
  expect(await pending(t)).toEqual([]);
  createStatus = 409;
  await expect(ask(t)).rejects.toThrow("busy");
  expect(await pending(t)).toHaveLength(1);
  held.set("mine", assignment("mine", handle));
  await settle(t);
  expect(held.size).toBe(1);
  vi.advanceTimersByTime(10 * minute + 1000);
  await sweep(t);
  expect(held.size).toBe(0);
  expect(releases()).toHaveLength(1);
});

test("STOP while create is in flight releases the late assignment", async () => {
  const t = await start();
  beforeCreateAnswer = async () => {
    vi.advanceTimersByTime(1000);
    await post(t, delivery({ content: text("STOP") }));
  };
  await expect(ask(t)).rejects.toThrow("busy");
  expect(await seats(t)).toEqual([]);
  expect(await pending(t)).toMatchObject([{ assignmentId: "asg_1" }]);
  await settle(t);
  expect(releases()).toHaveLength(1);
  expect(held.size).toBe(0);
});

test("crypto draws that collide with a live code leave both films reachable", async () => {
  const t = await start();
  await visit(t, other);
  const random = crypto.getRandomValues.bind(crypto);
  let i = 0;
  vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
    if (array instanceof Uint16Array && array.length === 1) {
      // Every ask draws only these two, so the second ask's first draw always collides.
      array[0] = [42, 43][i++ % 2];
      return array;
    }
    return random(array);
  });
  expect(await ask(t)).toEqual({ line, code: "0042", minutes: 30 });
  expect(await t.action(api.texting.photonSeats.optIn, { ...other, number })).toEqual({
    line,
    code: "0043",
    minutes: 30,
  });
  vi.advanceTimersByTime(1000);
  await post(t, delivery({ content: text("0042") }));
  expect(await seats(t)).toMatchObject([{ code: "0042", sent: true }, { code: "0043" }]);
  await post(t, delivery({ id: "msg_again", content: text("0043") }));
  await expire(t);
  expect(replies()).toHaveLength(2);
  expect(held.size).toBe(0);
});

test("a recovered id survives a failed DELETE without a second lookup", async () => {
  const t = await start();
  loseAnswer = releaseFails = true;
  await expect(ask(t)).rejects.toThrow("busy");
  vi.advanceTimersByTime(10 * minute + 1000);
  await sweep(t);
  expect(await pending(t)).toMatchObject([{ assignmentId: "asg_1" }]);
  await checkRows(t);
  listStatus = 403;
  releaseFails = false;
  vi.advanceTimersByTime(10 * minute + 1000);
  await sweep(t);
  expect(calls.map((c) => c.method)).toEqual(["POST", "GET", "DELETE", "DELETE"]);
  expect(held.size).toBe(0);
  expect(await pending(t)).toEqual([]);
});

test("keeps the line after the film until the seat ends, and a new ask uses that line", async () => {
  const t = await ready();
  await visit(t, other);
  await post(t, await coded(t));
  expect(replies()).toHaveLength(1);
  expect(await pending(t)).toEqual([]);
  await settle(t);
  expect(releases()).toEqual([]);
  const again = await t.action(api.texting.photonSeats.optIn, { ...other, number });
  expect(again).toMatchObject({ line, minutes: 30 });
  expect(calls.filter((c) => c.method === "POST" && c.path === assignments)).toHaveLength(1);
  vi.advanceTimersByTime(1000);
  await post(t, delivery({ id: "msg_two", content: text(again.code) }));
  await settle(t);
  expect(replies()[1].body).toMatchObject({
    content: { text: expect.stringContaining(other.filmKey) },
  });
  expect(releases()).toEqual([]);
  await expire(t);
  expect(releases()).toHaveLength(1);
  expect(held.size).toBe(0);
});

test("a film sent near the end of the half hour still holds the line two more minutes", async () => {
  const t = await ready();
  vi.advanceTimersByTime(29 * minute);
  await post(t, await coded(t));
  expect(replies()).toHaveLength(1);
  vi.advanceTimersByTime(minute + 30_000);
  await sweep(t);
  expect(releases()).toEqual([]);
  vi.advanceTimersByTime(minute);
  await sweep(t);
  expect(releases()).toHaveLength(1);
});

test("STOP right after the film releases the line at once, and no ask can take it back", async () => {
  const t = await ready();
  await post(t, await coded(t));
  await post(t, delivery({ id: "msg_stop", content: text("STOP") }));
  expect(await seats(t)).toEqual([]);
  await expect(ask(t)).rejects.toThrow("busy");
  await settle(t);
  expect(releases()).toHaveLength(1);
  expect(held.size).toBe(0);
});

test("a release queued by STOP is never taken back by a new ask", async () => {
  const t = await ready();
  await post(t, delivery({ content: text("STOP") }));
  await expect(ask(t)).rejects.toThrow("busy");
  await settle(t);
  expect(releases()).toHaveLength(1);
  expect(held.size).toBe(0);
});

test.each(["refused", "failed"] as const)(
  "a film Photon %s for good on the first try lets the next text with the code try again",
  async (answer) => {
    const t = await ready();
    const [{ _id: seatId }] = await seats(t);
    sendAnswer = answer;
    expect((await post(t, await coded(t))).status).toBe(200);
    expect(await seats(t)).toHaveLength(1);
    expect((await seats(t))[0].replyId).toBeUndefined();
    sendAnswer = undefined;
    expect((await post(t, await coded(t, "msg_again"))).status).toBe(200);
    await expire(t);
    expect(replies().map((r) => r.key)).toEqual([
      `reply-msg_in-${seatId}`,
      `reply-msg_again-${seatId}`,
    ]);
    expect(held.size).toBe(0);
    expect(logs).toContainEqual(["photon webhook skipped: send refused"]);
  },
);

test("a refusal on a retry keeps the seat for that message, since the first try may have landed", async () => {
  const t = await ready();
  const request = await coded(t);
  sendFails = true;
  expect((await post(t, request)).status).toBe(500);
  sendFails = false;
  sendAnswer = "refused";
  expect((await post(t, request)).status).toBe(200);
  expect(await seats(t)).toMatchObject([{ replyId: "msg_in" }]);
  sendAnswer = undefined;
  await post(t, await coded(t, "msg_again"));
  expect(replies()).toHaveLength(2);
  expect(new Set(replies().map((r) => r.key)).size).toBe(1);
});

test.each([
  [4, "film"],
  [5, "reminder"],
] as const)(
  "with %i other 4-digit numbers before the code, the text gets the %s",
  async (n, got) => {
    const t = await ready();
    const [seat] = await seats(t);
    const others = ["1000", "1001", "1002", "1003", "1004", "1005"]
      .filter((c) => c !== seat.code)
      .slice(0, n);
    await post(t, delivery({ content: text(`${others.join(" ")} code ${seat.code} thanks`) }));
    expect(replies()).toHaveLength(1);
    expect(replies()[0].body).toMatchObject({
      content: {
        text:
          got === "film"
            ? expect.stringContaining(keys.filmKey)
            : expect.stringContaining("4-digit"),
      },
    });
  },
);

test("a text stamped a few seconds before the ask still gets the film, an older one does not", async () => {
  const t = await ready();
  const [seat] = await seats(t);
  const asked = seat.expiresAt - 30 * minute;
  const stamped = (at: number, id: string) =>
    delivery({ id, createdAt: new Date(at).toISOString(), content: text(seat.code!) });
  await post(t, stamped(asked - 6000, "msg_old"));
  expect(replies()).toEqual([]);
  await post(t, stamped(asked - 3000, "msg_skew"));
  expect(replies()).toHaveLength(1);
});

test("a later seat on the number allows the same few seconds, counted from its own ask", async () => {
  const t = await ready();
  await visit(t, other);
  vi.advanceTimersByTime(10 * minute);
  const later = await t.action(api.texting.photonSeats.optIn, { ...other, number });
  const seat = (await seats(t)).find((s) => s.filmKey === other.filmKey)!;
  const asked = seat.expiresAt - 30 * minute;
  const stamped = (at: number, id: string) =>
    delivery({ id, createdAt: new Date(at).toISOString(), content: text(later.code) });
  vi.advanceTimersByTime(1000);
  await post(t, stamped(asked - 6000, "msg_old"));
  expect(replies()).toEqual([]);
  await post(t, stamped(asked - 3000, "msg_skew"));
  expect(replies()[0].body).toMatchObject({
    content: { text: expect.stringContaining(other.filmKey) },
  });
});

test("a redelivered text never sends its film twice while that seat lives", async () => {
  const t = await ready();
  await visit(t, other);
  vi.advanceTimersByTime(10 * minute);
  const later = await t.action(api.texting.photonSeats.optIn, { ...other, number });
  const [first] = await seats(t);
  vi.advanceTimersByTime(1000);
  const sentAt = new Date().toISOString();
  const both = () => delivery({ createdAt: sentAt, content: text(`${first.code} ${later.code}`) });
  await post(t, both());
  await post(t, both());
  expect(replies()).toHaveLength(1);
  expect(replies()[0].body).toMatchObject({
    content: { text: expect.stringContaining(keys.filmKey) },
  });
  // Once the first seat is gone, a late redelivery reaches the second film under its own key,
  // never the first film's cached answer. The sender knew both codes.
  vi.advanceTimersByTime(20 * minute);
  await sweep(t);
  expect(await seats(t)).toMatchObject([{ filmKey: other.filmKey }]);
  await post(t, both());
  expect(replies()).toHaveLength(2);
  expect(replies()[1].key).not.toBe(replies()[0].key);
  expect(replies()[1].body).toMatchObject({
    content: { text: expect.stringContaining(other.filmKey) },
  });
});

test("a failed GET on a later ask keeps a sent seat's hold on the line", async () => {
  const t = await ready();
  await visit(t, other);
  await post(t, await coded(t));
  getStatus = 500;
  await expect(t.action(api.texting.photonSeats.optIn, { ...other, number })).rejects.toThrow(
    "busy",
  );
  await settle(t);
  expect(await seats(t)).toMatchObject([{ filmKey: keys.filmKey, sent: true }]);
  expect(await pending(t)).toEqual([]);
  expect(releases()).toEqual([]);
});

test("a failed GET never drops a seat that another ask already confirmed", async () => {
  const t = await ready();
  await visit(t, other);
  const claim = () =>
    t.mutation(internal.texting.photonSeats.claim, {
      ...other,
      handleKey: handleKeyOf,
      caller: "group",
      codes: ["1111", "2222", "3333"],
    });
  const a = await claim();
  const b = await claim();
  expect(b).toMatchObject({ seatId: a.seatId, repeat: true });
  const confirm = (confirmed: boolean, repeat: boolean) =>
    t.mutation(internal.texting.photonSeats.confirm, {
      seatId: a.seatId,
      confirmed,
      gone: false,
      repeat,
    });
  expect(await confirm(true, true)).toBe(true);
  expect(await confirm(false, false)).toBe(false);
  expect((await seats(t)).map((s) => s.filmKey)).toEqual([keys.filmKey, other.filmKey]);
});

test("an assignment Photon made but the seat can't use is released by its id", async () => {
  const t = await start();
  assignedTo = handle;
  await expect(ask(t)).rejects.toThrow("busy");
  expect(await pending(t)).toMatchObject([{ assignmentId: "asg_1" }]);
  await settle(t);
  expect(pages).toEqual([]);
  expect(releases()).toHaveLength(1);
  expect(held.size).toBe(0);
});

test("stops reading the list at the page that holds the number", async () => {
  const t = await start();
  held.set("mine", assignment("mine", handle));
  firstPage();
  expect(await ask(t)).toMatchObject({ line });
  expect(pages).toEqual([""]);
});

test("a delivery set aside logs only why", async () => {
  const t = await ready();
  await post(t, delivery({ space: { id: "space", kind: "group" } }));
  expect(logs).toContainEqual([
    "photon webhook skipped: missing field, texting off or not a direct chat",
  ]);
  expect(replies()).toEqual([]);
});

test("asking again after the film gives a new code that sends the film again", async () => {
  const t = await ready();
  const [seat] = await seats(t);
  await post(t, await coded(t));
  const again = await ask(t);
  expect(again.code).not.toBe(seat.code);
  vi.advanceTimersByTime(1000);
  await post(t, delivery({ id: "msg_again", content: text(again.code) }));
  expect(replies()).toHaveLength(2);
  expect(replies()[1].body).toMatchObject({
    content: { text: expect.stringContaining(keys.filmKey) },
  });
});

test("only the message that reserved a seat can mark its film sent", async () => {
  const t = await ready();
  sendFails = true;
  await post(t, await coded(t));
  const [seat] = await seats(t);
  expect(seat.replyId).toBe("msg_in");
  await t.mutation(internal.texting.photonSeats.finish, {
    seatId: seat._id,
    messageId: "msg_other",
  });
  expect((await seats(t))[0].sent).toBeUndefined();
});

test("erasing a visit right after its film releases the line at once", async () => {
  const t = await ready();
  await post(t, await coded(t));
  await t.mutation(api.visits.erase, { token: keys.token });
  expect(await seats(t)).toEqual([]);
  await settle(t);
  expect(releases()).toHaveLength(1);
  expect(held.size).toBe(0);
});

test("a sent seat holds the line only two minutes, so it never ties up the shared seats", async () => {
  const t = await ready();
  await post(t, await coded(t));
  expect((await seats(t))[0].expiresAt - Date.now()).toBeLessThanOrEqual(2 * minute + 1000);
  vi.advanceTimersByTime(2 * minute + 1000);
  await sweep(t);
  expect(await seats(t)).toEqual([]);
  expect(releases()).toHaveLength(1);
});

test("a new text with an old code and a new one sends the new film; thanks after a film gets silence", async () => {
  const t = await ready();
  await visit(t, other);
  const [first] = await seats(t);
  await post(t, await coded(t));
  await post(t, delivery({ id: "msg_thanks", content: text("thank you!") }));
  expect(replies()).toHaveLength(1);
  const later = await t.action(api.texting.photonSeats.optIn, { ...other, number });
  vi.advanceTimersByTime(1000);
  await post(t, delivery({ id: "msg_both", content: text(`${first.code} ${later.code}`) }));
  expect(replies()).toHaveLength(2);
  expect(replies()[1].body).toMatchObject({
    content: { text: expect.stringContaining(other.filmKey) },
  });
});

test.each([408, 425, 429])(
  "a %i on create may hide an assignment, so it is looked up and released",
  async (status) => {
    const t = await start();
    createStatus = status;
    // The SDK retries these itself with a backoff, so run the clock while it waits. Move it only
    // while a timer is pending, and otherwise give the real work (crypto, the database) a turn:
    // a fixed run of clock steps can end before the first backoff starts on a busy runner.
    let outcome: string | undefined;
    void ask(t).then(
      () => (outcome = "resolved"),
      (error: Error) => (outcome = error.message),
    );
    let waited = 0;
    for (let turn = 0; outcome === undefined && turn < 100_000; turn++) {
      if (vi.getTimerCount() > 0 && waited < 20 * 30_000) {
        await vi.advanceTimersByTimeAsync(30_000);
        waited += 30_000;
      } else await realTurn();
    }
    expect(outcome).toContain("busy");
    expect(await seats(t)).toEqual([]);
    expect(await pending(t)).toHaveLength(1);
  },
);

test("a failed lookup after a 409 reaches Sentry with the lookup status", async () => {
  vi.stubEnv("SENTRY_DSN", "https://publickey@o1.ingest.us.sentry.io/2");
  const t = await start();
  createStatus = 409;
  listStatus = 403;
  await expect(ask(t)).rejects.toThrow("busy");
  await settle(t);
  expect(await pending(t)).toHaveLength(1);
  expect(reported.map((body) => JSON.parse(body.split("\n")[2]).tags)).toEqual([
    { runtime: "convex", step: "photon lookup", status: "403" },
  ]);
  privateData(reported);
});

test("Photon failures reach Sentry as the step and status only", async () => {
  vi.stubEnv("SENTRY_DSN", "https://publickey@o1.ingest.us.sentry.io/2");
  const t = await ready();
  sendFails = true;
  expect((await post(t, await coded(t))).status).toBe(500);
  sendFails = false;
  await post(t, await coded(t));
  releaseFails = true;
  vi.advanceTimersByTime(3 * minute);
  await sweep(t);
  const tags = reported.map((body) => JSON.parse(body.split("\n")[2]).tags);
  expect(tags).toEqual([
    { runtime: "convex", step: "photon send", status: "500" },
    { runtime: "convex", step: "photon release", status: "500" },
  ]);
  privateData(reported);
  for (const body of reported) expect(body).not.toContain(keys.filmKey);
});

test.each([
  ["refused", "403"],
  ["failed", "none"],
] as const)("a send Photon %s for good reaches Sentry once, as HTTP %s", async (answer, status) => {
  vi.stubEnv("SENTRY_DSN", "https://publickey@o1.ingest.us.sentry.io/2");
  const t = await ready();
  sendAnswer = answer;
  expect((await post(t, await coded(t))).status).toBe(200);
  await settle(t);
  expect(reported.map((body) => JSON.parse(body.split("\n")[2]).tags)).toEqual([
    { runtime: "convex", step: "photon send", status },
  ]);
  privateData(reported);
});

test("nothing is scheduled for Sentry without SENTRY_DSN", async () => {
  vi.stubEnv("SENTRY_DSN", "");
  const t = await ready();
  sendFails = true;
  expect((await post(t, await coded(t))).status).toBe(500);
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  expect(jobs.filter((job) => job.name.includes("report"))).toEqual([]);
  await settle(t);
  expect(reported).toEqual([]);
});
