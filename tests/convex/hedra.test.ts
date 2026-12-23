import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { internalMutation, internalQuery } from "../../convex/_generated/server";
import { isMediaFile, MIN_MEDIA_BYTES, money, planFor } from "../../convex/hedra";
import { specs, type LookSpec } from "../../convex/hedraSpecs";
import schema from "../../convex/schema";
import { JOBS } from "../../jobs";
import { clipFile, pictureFile } from "../../src/assets";
import { modules } from "./test.setup";

// Snapshot the real catalog before the barber fixture is installed.
const catalog = { ...specs };

test("spec keys match their slugs and backend plans cover every app picture and clip", () => {
  for (const [key, look] of Object.entries(catalog)) {
    expect(key).toBe(look.slug);
    expect(key).not.toContain("/");
  }
  for (const job of JOBS) {
    if (job.media !== "backend") continue;
    expect(Object.hasOwn(catalog, job.slug)).toBe(true);
    const names = planFor(catalog[job.slug]).map(({ name }) => name);
    const playable = { ...job, media: Object.fromEntries(names.map((name) => [name, name])) };
    expect(names).toContain(pictureFile(playable, "start"));
    for (const { key } of job.steps) {
      for (const kind of ["wrong", "right"]) {
        expect(names).toContain(pictureFile(playable, `${key}-${kind}`));
        expect(names).toContain(clipFile(playable, `${key}-${kind}`));
      }
    }
  }
});

/** A download that starts like a file Hedra sends and is as long as the smallest one allowed. */
const download = (...head: number[]) =>
  new Response(new Uint8Array([...head, ...new Uint8Array(MIN_MEDIA_BYTES - head.length)]));
const ftyp = [0, 0, 0, 0x18, ...new TextEncoder().encode("ftypisom")];
const picturePng = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A PNG picture. */
const picture = () => download(...picturePng);
/** An MP4 clip. */
const clip = () => download(...ftyp);

const spec: LookSpec = {
  slug: "barber",
  man: "garden-man",
  scene: "A barber shop. ",
  keep: "Same shop. ",
  start: "He smiles.",
  steps: [
    {
      key: "1",
      wrong: "Wet hat.",
      wrongMove: "He washes the hat.",
      right: "Wet hair.",
      rightMove: "He washes his hair.",
    },
    {
      key: "2",
      wrong: "Comb upside down.",
      wrongMove: "He flips the comb.",
      right: "Hair neat.",
      rightMove: "He combs his hair.",
    },
  ],
};

describe("Hedra prices", () => {
  test.each(["estimated_cost", "cost", "amount", "price", "total"])(
    "reads %s, including nested USD and zero",
    (key) => {
      expect(money({ [key]: { amount: "0.068332", currency: "usd" } })).toBe(0.068332);
      expect(money({ [key]: 0 })).toBe(0);
    },
  );
  test("uses the script's order and skips nulls", () => {
    expect(money({ estimated_cost: null, amount: 4, cost: 2 })).toBe(2);
    expect(money({ estimated_cost: 3, cost: 2 })).toBe(3);
  });
  test("never reads a balance or available funds as a price", () => {
    for (const key of ["balance", "available"]) {
      expect(() => money({ [key]: 1 })).toThrow("price");
      expect(() => money({ cost: { [key]: 0 } })).toThrow("price");
    }
  });
  test("refuses other currencies, unknown shapes and unsafe amounts", () => {
    for (const reply of [
      { cost: 1, currency: "GBP" },
      { currency: "EUR", cost: { amount: 2 } },
      { cost: { amount: 2, currency: "CAD" } },
      { credits: 1 },
      null,
      {},
      [],
      ...[NaN, Infinity, -1, true, " ", "1 dollar", "Infinity", []].map((cost) => ({ cost })),
    ])
      expect(() => money(reply)).toThrow();
  });
});

test("the two steps match stills(), clips('wrong') and clips('right') in make_clips.py", () => {
  const scene =
    "Hand-drawn 2D animated film still for adults, clean ink lines, flat warm colours, plain background. One adult man about 30 with short brown hair, a green apron, a white shirt and brown boots, whole body in view. A barber shop. No text, no letters, no logos, no other people. ";
  const move =
    "Fixed camera. Hand-drawn 2D animation. Slow, clear, large movements. Nobody speaks. No text. ";
  expect(planFor(spec)).toEqual([
    {
      name: "barber/0-start",
      model: "nano-banana-3",
      input: {
        prompt:
          scene +
          "The same man, in the same clothes and the same drawing style as the reference picture, now in a new place. He smiles.",
        aspect_ratio: "16:9",
        resolution: "1K",
        images: [{ source: "asset", asset_id: "garden-man" }],
      },
    },
    {
      name: "barber/1-wrong",
      model: "nano-banana-3",
      input: {
        prompt: scene + "Same shop. Wet hat.",
        aspect_ratio: "16:9",
        resolution: "1K",
        images: [{ ref: "barber/0-start" }],
      },
    },
    {
      name: "barber/1-right",
      model: "nano-banana-3",
      input: {
        prompt: scene + "Same shop. Wet hair.",
        aspect_ratio: "16:9",
        resolution: "1K",
        images: [{ ref: "barber/0-start" }, { ref: "barber/1-wrong" }],
      },
    },
    {
      name: "barber/2-wrong",
      model: "nano-banana-3",
      input: {
        prompt: scene + "Same shop. Comb upside down.",
        aspect_ratio: "16:9",
        resolution: "1K",
        images: [{ ref: "barber/0-start" }, { ref: "barber/1-right" }],
      },
    },
    {
      name: "barber/2-right",
      model: "nano-banana-3",
      input: {
        prompt: scene + "Same shop. Hair neat.",
        aspect_ratio: "16:9",
        resolution: "1K",
        images: [{ ref: "barber/0-start" }, { ref: "barber/2-wrong" }],
      },
    },
    {
      name: "barber/clip-1-wrong",
      model: "minimax-h3-max-turbo",
      input: {
        prompt: move + "He washes the hat.",
        resolution: "768p",
        duration_ms: 5000,
        start_image: { ref: "barber/0-start" },
        end_image: { ref: "barber/1-wrong" },
      },
    },
    {
      name: "barber/clip-2-wrong",
      model: "minimax-h3-max-turbo",
      input: {
        prompt: move + "He flips the comb.",
        resolution: "768p",
        duration_ms: 5000,
        start_image: { ref: "barber/1-right" },
        end_image: { ref: "barber/2-wrong" },
      },
    },
    {
      name: "barber/clip-1-right",
      model: "minimax-h3-max-turbo",
      input: {
        prompt: move + "He washes his hair.",
        resolution: "768p",
        duration_ms: 5000,
        start_image: { ref: "barber/1-wrong" },
        end_image: { ref: "barber/1-right" },
      },
    },
    {
      name: "barber/clip-2-right",
      model: "minimax-h3-max-turbo",
      input: {
        prompt: move + "He combs his hair.",
        resolution: "768p",
        duration_ms: 5000,
        start_image: { ref: "barber/2-wrong" },
        end_image: { ref: "barber/2-right" },
      },
    },
  ]);
});

const start = () => convexTest({ schema, modules });
const hedra = internal.hedra;
const first = { name: "barber/0-start", model: "nano-banana-3", input: { prompt: "Smile." } };
const reservation = { ...first, input: JSON.stringify(first.input), estimate: 0.6 };
const base = "https://api.hedra.com/v3";
const file = "https://storage.test/file";
const fetchMock = vi.fn<typeof fetch>();
const complete = (asset_id: string) =>
  Response.json({
    status: "COMPLETED",
    estimated_cost: 0.6,
    cost: "0.75",
    outputs: [{ status: "COMPLETED", url: file, asset_id }],
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("HEDRA_CAP_USD", "1");
  vi.stubEnv("HEDRA_API_KEY", "test-key");
  vi.stubGlobal("fetch", fetchMock);
  specs.barber = spec;
});

afterEach(() => {
  delete specs.barber;
  Object.assign(specs, catalog);
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("the shared spending cap", () => {
  test.each([undefined, "", "0", "-1", "Infinity", "invalid"])(
    "refuses cap %s before estimating",
    async (cap) => {
      vi.stubEnv("HEDRA_CAP_USD", cap);
      const t = start();
      await expect(t.mutation(hedra.reserve, reservation)).rejects.toThrow("HEDRA_CAP_USD");
      await expect(t.action(hedra.make, first)).rejects.toThrow("HEDRA_CAP_USD");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  test("refuses a blank key and an unrecognized estimate without submitting", async () => {
    const t = start();
    vi.stubEnv("HEDRA_API_KEY", "  ");
    await expect(t.action(hedra.make, first)).rejects.toThrow("HEDRA_API_KEY");
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv("HEDRA_API_KEY", "test-key");
    fetchMock.mockResolvedValueOnce(Response.json({ credits: 1 }));
    await expect(t.action(hedra.make, first)).rejects.toThrow("price");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await t.query(hedra.named, { name: first.name })).toBeNull();
  });

  test("reserves once by name and counts the higher amount even for a failure", async () => {
    const t = start();
    const row = await t.mutation(hedra.reserve, reservation);
    expect(row).toMatchObject({ ...reservation, status: "reserved" });
    expect(row.idem).toMatch(/^first-day-barber-0-start-\d+$/);
    expect(await t.mutation(hedra.reserve, { ...reservation, estimate: 3, input: "{}" })).toEqual(
      row,
    );
    const reserve = (estimate: number) =>
      t.mutation(hedra.reserve, { ...reservation, name: "other/0-start", estimate });
    await expect(reserve(-1)).rejects.toThrow("estimate");
    await expect(reserve(0)).rejects.toThrow("estimate");
    await expect(reserve(0.41)).rejects.toThrow("over the Hedra cap");
    await t.run((ctx) => ctx.db.patch("hedraJobs", row._id, { status: "failed", cost: 0.75 }));
    // The new job counts at 125% too: $0.75 + 1.25 x $0.20 is exactly the $1 cap.
    await expect(reserve(0.2001)).rejects.toThrow("over the Hedra cap");
    expect(await reserve(0.2)).toMatchObject({ status: "reserved" });
  });

  test("allows the exact decimal limit, with no extra fraction of a cent", async () => {
    vi.stubEnv("HEDRA_CAP_USD", "0.3");
    const t = start();
    const reserve = (name: string, estimate: number) =>
      t.mutation(hedra.reserve, { ...reservation, name, estimate });
    const a = await reserve("a", 0.1);
    await t.run((ctx) => ctx.db.patch("hedraJobs", a._id, { status: "done", cost: 0.1 }));
    // $0.10 done + 1.25 x $0.16 in flight = $0.30 exactly.
    await reserve("b", 0.16);
    await expect(reserve("c", 0.000001)).rejects.toThrow("over the Hedra cap");
  });

  test.each(["reserved", "sent"] as const)(
    "holds exactly 25% extra for a %s row without a cost",
    async (status) => {
      vi.stubEnv("HEDRA_CAP_USD", "0.3");
      const t = start();
      const row = await t.mutation(hedra.reserve, { ...reservation, estimate: 0.07 });
      await t.run((ctx) => ctx.db.patch("hedraJobs", row._id, { status }));
      const reserve = (estimate: number) =>
        t.mutation(hedra.reserve, { ...reservation, name: "other", estimate });
      // 1.25 x $0.07 + 1.25 x $0.17 = $0.30 exactly.
      await expect(reserve(0.170001)).rejects.toThrow("over the Hedra cap");
      expect(await reserve(0.17)).toMatchObject({ status: "reserved" });
    },
  );

  test("a charge read mid-job keeps the margin, and a bigger one counts in full", async () => {
    const { t, id } = await sent();
    await t.mutation(hedra.charge, { id, cost: 0 });
    const reserve = (name: string, estimate: number) =>
      t.mutation(hedra.reserve, { ...reservation, name, estimate });
    // Still $0.75 for the sent job, so 1.25 x $0.20 fills the $1 cap.
    await expect(reserve("other", 0.2001)).rejects.toThrow("over the Hedra cap");
    await t.mutation(hedra.charge, { id, cost: 0.8 });
    // $0.80 charged is more than the margin: 1.25 x $0.16 fills the cap.
    await expect(reserve("other", 0.1601)).rejects.toThrow("over the Hedra cap");
    expect(await reserve("other", 0.16)).toMatchObject({ status: "reserved" });
  });

  test("two reservations that together pass the cap cannot both succeed", async () => {
    const t = start();
    const results = await Promise.allSettled(
      ["a", "b"].map((name) => t.mutation(hedra.reserve, { ...reservation, name })),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(String(results.find((r) => r.status === "rejected")?.reason)).toContain(
      "over the Hedra cap",
    );
    expect(await t.run((ctx) => ctx.db.query("hedraJobs").collect())).toHaveLength(1);
  });
});

test.each([400, 404, 422])("a refused submit fails the row on HTTP %i", async (status) => {
  const t = start();
  const { _id: id } = await t.mutation(hedra.reserve, reservation);
  fetchMock.mockResolvedValueOnce(new Response(null, { status }));
  const error = `Hedra refused the job (HTTP ${status}).`;
  await expect(t.action(hedra.make, first)).rejects.toThrow(error);
  const row = await t.query(hedra.get, { id });
  expect(row).toMatchObject({ status: "failed", error });
  expect(row?.jobId).toBeUndefined();
  expect(row?.submittingUntil).toBeUndefined();
  expect(await t.mutation(hedra.claim, { id, name: first.name })).toBeNull();
});

test.each([undefined, null, "bad", {}, { job_id: 1 }, { job_id: "" }])(
  "a reply without a usable job id leaves a reserved row with an error (%j)",
  async (reply) => {
    const t = start();
    const { _id: id } = await t.mutation(hedra.reserve, reservation);
    fetchMock.mockResolvedValueOnce(reply === undefined ? new Response() : Response.json(reply));
    const error = "No job id in Hedra's reply.";
    await expect(t.action(hedra.make, first)).rejects.toThrow(error);
    expect(await t.query(hedra.get, { id })).toMatchObject({ status: "reserved", error });
    vi.advanceTimersByTime(60000);
    fetchMock.mockResolvedValueOnce(Response.json({ job_id: "retry" }));
    await t.action(hedra.make, first);
    const row = await t.query(hedra.get, { id });
    expect(row).toMatchObject({ status: "sent", jobId: "retry" });
    expect(row?.error).toBeUndefined();
  },
);

test.each([401, 403, 429, 500, 503])(
  "HTTP %i records the error and lets the next run resend at once",
  async (status) => {
    const t = start();
    const row = await t.mutation(hedra.reserve, reservation);
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    const error = `Hedra returned HTTP ${status}.`;
    await expect(t.action(hedra.make, first)).rejects.toThrow(error);
    expect(await t.query(hedra.get, { id: row._id })).toEqual({ ...row, error });
    // A bad key fixed, or a busy server free again: no wait, and the same key is sent.
    fetchMock.mockResolvedValueOnce(Response.json({ job_id: "again" }));
    await t.action(hedra.make, first);
    expect(await t.query(hedra.get, { id: row._id })).toMatchObject({ status: "sent" });
    const bodies = fetchMock.mock.calls.map(([, options]) => JSON.parse(String(options?.body)));
    expect(bodies.map((body) => body.idempotency_key)).toEqual([row.idem, row.idem]);
  },
);

test("a submit with no reply keeps its lease, so nothing resends for 60 seconds", async () => {
  const t = start();
  const row = await t.mutation(hedra.reserve, reservation);
  fetchMock.mockRejectedValueOnce(new Error("lost reply"));
  await expect(t.action(hedra.make, first)).rejects.toThrow("lost reply");
  expect(await t.query(hedra.get, { id: row._id })).toEqual({
    ...row,
    submittingUntil: Date.now() + 60000,
    lease: expect.any(String),
  });
  await expect(t.action(hedra.make, first)).rejects.toThrow("being sent");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("only one caller can claim a submission for 60 seconds", async () => {
  const t = start();
  const { _id: id } = await t.mutation(hedra.reserve, reservation);
  expect(await t.mutation(hedra.claim, { id, name: first.name })).toEqual(expect.any(String));
  vi.advanceTimersByTime(59999);
  expect(await t.mutation(hedra.claim, { id, name: first.name })).toBeNull();
  // A second sender stops with an error, so advance never runs past an unsent job.
  await expect(t.action(hedra.make, first)).rejects.toThrow("being sent");
  expect(fetchMock).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  fetchMock.mockResolvedValueOnce(Response.json({ job_id: "only" }));
  const results = await Promise.allSettled([
    t.action(hedra.make, first),
    t.action(hedra.make, first),
  ]);
  expect(results.some((r) => r.status === "fulfilled")).toBe(true);
  for (const r of results)
    if (r.status === "rejected") expect(String(r.reason)).toContain("being sent");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect((await t.query(hedra.get, { id }))?.submittingUntil).toBeUndefined();
  expect(await t.mutation(hedra.claim, { id, name: first.name })).toBeNull();
});

test("a lost reply reuses the saved submission, and a known job id prevents a second job", async () => {
  const t = start();
  fetchMock
    .mockResolvedValueOnce(Response.json({ estimated_cost: 0.6 }))
    .mockRejectedValueOnce(new Error("lost reply"))
    .mockResolvedValueOnce(Response.json({ job_id: "job1" }));
  await expect(t.action(hedra.make, first)).rejects.toThrow("lost reply");
  const row = await t.query(hedra.named, { name: first.name });
  expect(row).toMatchObject({ ...reservation, status: "reserved" });
  vi.advanceTimersByTime(60000);
  await t.action(hedra.make, { ...first, input: {}, model: "changed" });
  expect(await t.query(hedra.named, { name: first.name })).toMatchObject({
    status: "sent",
    jobId: "job1",
    sentAt: expect.any(Number),
  });
  await t.action(hedra.make, first);
  const model = base + "/models/nano-banana-3";
  expect(
    fetchMock.mock.calls.map(([url, options]) => [
      url,
      options?.method,
      JSON.parse(String(options?.body)),
    ]),
  ).toEqual([
    [model + "/estimate", "POST", { input: first.input }],
    [model, "POST", { input: first.input, idempotency_key: row!.idem }],
    [model, "POST", { input: first.input, idempotency_key: row!.idem }],
  ]);
  expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toHaveLength(
    1,
  );
});

async function sent(t = start()) {
  const { _id: id } = await t.mutation(hedra.reserve, reservation);
  await t.run((ctx) => ctx.db.patch("hedraJobs", id, { status: "sent", jobId: "job1" }));
  return { t, id };
}

test("a recorded id without a scheduled poll resumes without a submission", async () => {
  const { t, id } = await sent();
  await t.action(hedra.make, first);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toMatchObject(
    [{ name: "hedra:poll", args: [{ id, tries: 0 }] }],
  );
});

test("model and job ids stay in one path segment", async () => {
  const t = start();
  fetchMock
    .mockResolvedValueOnce(Response.json({ cost: 0.1 }))
    .mockResolvedValueOnce(Response.json({ job_id: "j/a?#" }))
    .mockResolvedValueOnce(Response.json({ status: "FAILED" }));
  await t.action(hedra.make, { ...first, model: "m/a?#" });
  const row = await t.query(hedra.named, { name: first.name });
  await t.action(hedra.poll, { id: row!._id, tries: 0 });
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    base + "/models/m%2Fa%3F%23/estimate",
    base + "/models/m%2Fa%3F%23",
    base + "/jobs/j%2Fa%3F%23",
  ]);
});

test("poll stores the file, keeps the key on Hedra and advances once", async () => {
  const { t, id } = await sent();
  const timeout = vi.spyOn(AbortSignal, "timeout");
  fetchMock.mockResolvedValueOnce(complete("asset1")).mockResolvedValueOnce(picture());
  await t.action(hedra.poll, { id, tries: 0 });
  const row = await t.query(hedra.get, { id });
  expect(row).toMatchObject({
    status: "done",
    cost: 0.75,
    assetId: "asset1",
    doneAt: expect.any(Number),
  });
  // The whole download is kept, byte for byte.
  const kept = await t.run(async (ctx) => (await ctx.storage.get(row!.storageId!))?.arrayBuffer());
  expect(new Uint8Array(kept!)).toEqual(new Uint8Array(await picture().arrayBuffer()));
  await t.action(hedra.poll, { id, tries: 1 });
  await t.action(hedra.make, first);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const [job, download] = fetchMock.mock.calls;
  expect(timeout.mock.calls).toEqual([[30000], [120000]]);
  expect(job[1]?.signal).toBe(timeout.mock.results[0].value);
  expect(download[1]?.signal).toBe(timeout.mock.results[1].value);
  expect(job[0]).toBe(base + "/jobs/job1");
  expect(job[1]?.method).toBe("GET");
  expect(new Headers(job[1]?.headers).get("Authorization")).toBe("Key test-key");
  expect(download[0]).toBe(file);
  expect(new Headers(download[1]?.headers).has("Authorization")).toBe(false);
  expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toMatchObject(
    [{ name: "hedra:advance", args: [{ slug: "barber" }] }],
  );
});

test.each([
  [{ cost: null }, undefined],
  [{}, undefined],
  [{ cost: 0.5, currency: null }, 0.5],
  [{ cost: "0.5" }, 0.5],
])("a finished job with %j is stored at once, with charge %s", async (price, cost) => {
  const { t, id } = await sent();
  fetchMock
    .mockResolvedValueOnce(
      Response.json({
        status: "COMPLETED",
        ...price,
        outputs: [{ status: "COMPLETED", asset_id: "a", url: file }],
      }),
    )
    .mockResolvedValueOnce(picture());
  await t.action(hedra.poll, { id, tries: 0 });
  const row = await t.query(hedra.get, { id });
  expect(row).toMatchObject({ status: "done", assetId: "a" });
  expect(row?.cost).toBe(cost);
});

test("a download that is not a picture or a clip is retried, not stored", async () => {
  const { t, id } = await sent();
  fetchMock.mockResolvedValueOnce(complete("a")).mockResolvedValueOnce(
    // As long as a real file, so the first bytes alone turn it away.
    new Response("<html>Service busy</html>".padEnd(MIN_MEDIA_BYTES, " "), {
      headers: { "content-type": "text/html" },
    }),
  );
  await t.action(hedra.poll, { id, tries: 0 });
  expect(await t.query(hedra.get, { id })).toMatchObject({ status: "sent" });
  expect(await t.run((ctx) => ctx.db.system.query("_storage").collect())).toEqual([]);
  await expectRetry({ t, id });
});

test.each([
  ["a picture cut short", "barber/0-start", new Response(new Uint8Array(picturePng))],
  ["a picture where a clip belongs", "barber/clip-1-wrong", picture()],
  ["a clip where a picture belongs", "barber/0-start", clip()],
])("a download that is %s is retried, not stored", async (_, name, body) => {
  const t = start();
  const { _id: id } = await t.mutation(hedra.reserve, { ...reservation, name });
  await t.run((ctx) => ctx.db.patch("hedraJobs", id, { status: "sent", jobId: "job1" }));
  fetchMock.mockResolvedValueOnce(complete("a")).mockResolvedValueOnce(body);
  await t.action(hedra.poll, { id, tries: 0 });
  expect(await t.query(hedra.get, { id })).toMatchObject({ status: "sent" });
  expect(await t.run((ctx) => ctx.db.system.query("_storage").collect())).toEqual([]);
});

test("a whole clip for a clip is kept", async () => {
  const t = start();
  const name = "barber/clip-1-wrong";
  const { _id: id } = await t.mutation(hedra.reserve, { ...reservation, name });
  await t.run((ctx) => ctx.db.patch("hedraJobs", id, { status: "sent", jobId: "job1" }));
  fetchMock.mockResolvedValueOnce(complete("a")).mockResolvedValueOnce(clip());
  await t.action(hedra.poll, { id, tries: 0 });
  expect(await t.query(hedra.get, { id })).toMatchObject({ status: "done", assetId: "a" });
});

test("the files Hedra sends are known by their first bytes, pictures apart from clips", () => {
  const bytes = (...b: (number | string)[]) =>
    new Uint8Array(
      b.flatMap((x) => (typeof x === "string" ? [...x].map((c) => c.charCodeAt(0)) : [x])),
    );
  const pictures = [
    bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a),
    bytes(0xff, 0xd8, 0xff, 0xe0),
    bytes("RIFF", 0, 0, 0, 0, "WEBP"),
  ];
  const clips = [bytes(0, 0, 0, 0x18, "ftypisom"), bytes(0x1a, 0x45, 0xdf, 0xa3)];
  for (const head of pictures) {
    expect(isMediaFile(head, false)).toBe(true);
    expect(isMediaFile(head, true)).toBe(false);
  }
  for (const head of clips) {
    expect(isMediaFile(head, true)).toBe(true);
    expect(isMediaFile(head, false)).toBe(false);
  }
  for (const head of [bytes("<html>"), bytes('{"error":'), bytes()])
    for (const clip of [false, true]) expect(isMediaFile(head, clip)).toBe(false);
});
test("a download that redirects off https is retried, not stored", async () => {
  const { t, id } = await sent();
  const plain = picture();
  Object.defineProperty(plain, "url", { value: "http://storage.test/file" });
  fetchMock
    .mockResolvedValueOnce(
      Response.json({
        status: "COMPLETED",
        outputs: [{ status: "COMPLETED", asset_id: "a", url: file }],
      }),
    )
    .mockResolvedValueOnce(plain);
  await t.action(hedra.poll, { id, tries: 0 });
  expect(await t.query(hedra.get, { id })).toMatchObject({ status: "sent" });
  await expectRetry({ t, id });
});

async function expectRetry({ t, id }: Awaited<ReturnType<typeof sent>>) {
  expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toMatchObject(
    [{ name: "hedra:poll", args: [{ id, tries: 1 }] }],
  );
}

test.each([
  { cost: "bad" },
  { cost: 1, currency: "CAD" },
  { cost: 1, currency: ["USD"] },
  { cost: { amount: "0.50", currency: null } },
])(
  "a finished job with an unreadable charge %j keeps its file and its 125% hold",
  async (price) => {
    const { t, id } = await sent();
    fetchMock
      .mockResolvedValueOnce(
        Response.json({
          status: "COMPLETED",
          ...price,
          outputs: [{ status: "COMPLETED", asset_id: "a", url: file }],
        }),
      )
      .mockResolvedValueOnce(picture());
    await t.action(hedra.poll, { id, tries: 0 });
    const row = await t.query(hedra.get, { id });
    expect(row).toMatchObject({ status: "done", assetId: "a" });
    expect(row?.cost).toBeUndefined();
    // Still held at $0.75 of the $1 cap: 1.25 x $0.20 fills it.
    const reserve = (estimate: number) =>
      t.mutation(hedra.reserve, { ...reservation, name: "other", estimate });
    await expect(reserve(0.2001)).rejects.toThrow("over the Hedra cap");
    expect(await reserve(0.2)).toMatchObject({ status: "reserved" });
  },
);

test("a finished job whose price never came stays held at 125%", async () => {
  const { t, id } = await sent();
  fetchMock
    .mockResolvedValueOnce(
      Response.json({
        status: "COMPLETED",
        cost: null,
        outputs: [{ status: "COMPLETED", asset_id: "a", url: file }],
      }),
    )
    .mockResolvedValueOnce(picture());
  await t.action(hedra.poll, { id, tries: 0 });
  expect(await t.query(hedra.get, { id })).toMatchObject({ status: "done" });
  await expect(
    t.mutation(hedra.reserve, { ...reservation, name: "other", estimate: 0.2001 }),
  ).rejects.toThrow("over the Hedra cap");
});

test.each(["missing key", "request timeout", "download timeout"])(
  "poll retries a %s",
  async (failure) => {
    const { t, id } = await sent();
    if (failure === "missing key") vi.stubEnv("HEDRA_API_KEY", "");
    else {
      if (failure === "download timeout") fetchMock.mockResolvedValueOnce(complete("asset"));
      fetchMock.mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"));
    }
    await t.action(hedra.poll, { id, tries: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(
      failure === "missing key" ? 0 : failure === "request timeout" ? 1 : 2,
    );
    await expectRetry({ t, id });
  },
);

test.each(["charge", "finish", "lost finish reply"])(
  "poll retries a thrown %s and keeps only owned files",
  async (failure) => {
    const fail = vi.fn(() => {
      throw new Error(failure);
    });
    const broken = internalMutation({ handler: fail });
    // A lost finish reply means the second get already sees the stored file.
    const get = internalQuery(async (ctx) => {
      const row = await ctx.db.query("hedraJobs").unique();
      const stored = await ctx.db.system.query("_storage").unique();
      return stored ? { ...row, status: "done", storageId: stored._id } : row;
    });
    const client = convexTest({
      schema,
      modules: {
        ...modules,
        "../../convex/hedra.ts": async () => ({
          ...(await import("../../convex/hedra")),
          [failure === "charge" ? "charge" : "finish"]: broken,
          ...(failure === "lost finish reply" ? { get } : {}),
        }),
      },
    });
    const { t, id } = await sent(client);
    fetchMock.mockResolvedValueOnce(complete("a")).mockResolvedValueOnce(picture());
    await t.action(hedra.poll, { id, tries: 0 });
    expect(fail).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(failure === "charge" ? 1 : 2);
    expect(await t.run((ctx) => ctx.db.system.query("_storage").collect())).toHaveLength(
      failure === "lost finish reply" ? 1 : 0,
    );
    await expectRetry({ t, id });
  },
);

test.each(["http://storage.test/file", 123, { url: file }])(
  "poll skips unsafe download URL %j",
  async (url) => {
    const { t, id } = await sent();
    fetchMock.mockResolvedValueOnce(
      Response.json({
        status: "COMPLETED",
        outputs: [{ status: "COMPLETED", asset_id: "a", url }],
      }),
    );
    await t.action(hedra.poll, { id, tries: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expectRetry({ t, id });
  },
);

test.each(["FAILED", "CANCELLED", "CANCELED", "EXPIRED", "ERROR"])(
  "poll fails on %s from either the job or the output",
  async (status) => {
    for (const onJob of [true, false]) {
      const { t, id } = await sent();
      fetchMock.mockResolvedValueOnce(
        Response.json({
          status: onJob ? status : "COMPLETED",
          outputs: [{ status: onJob ? "COMPLETED" : status, asset_id: "a", url: file }],
        }),
      );
      await t.action(hedra.poll, { id, tries: 0 });
      expect((await t.query(hedra.get, { id }))?.status).toBe("failed");
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  },
);

test("charge ignores invalid costs and only increases the recorded cost", async () => {
  const { t, id } = await sent();
  for (const cost of [-1, Infinity, -Infinity, NaN]) {
    await t.mutation(hedra.charge, { id, cost });
    expect((await t.query(hedra.get, { id }))?.cost).toBeUndefined();
  }
  for (const cost of [0, 0.5, 0.75, 0.75, 0.25]) await t.mutation(hedra.charge, { id, cost });
  expect((await t.query(hedra.get, { id }))?.cost).toBe(0.75);
});

test("the charge counts while a download waits to retry", async () => {
  const { t, id } = await sent();
  fetchMock
    .mockResolvedValueOnce(complete("asset1"))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  await t.action(hedra.poll, { id, tries: 0 });
  expect(await t.query(hedra.get, { id })).toMatchObject({ status: "sent", cost: 0.75 });
  await expect(
    t.mutation(hedra.reserve, { ...reservation, name: "other", estimate: 0.3 }),
  ).rejects.toThrow("over the Hedra cap");
  expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toMatchObject(
    [{ name: "hedra:poll", args: [{ id, tries: 1 }] }],
  );
});

test("a failed job keeps its charge and never submits again", async () => {
  const { t, id } = await sent();
  fetchMock.mockResolvedValueOnce(
    Response.json({ status: "FAILED", cost: "0.25", error: "failed job" }),
  );
  await t.action(hedra.poll, { id, tries: 0 });
  // A failed item stops the run loudly instead of being skipped.
  await expect(t.action(hedra.make, first)).rejects.toThrow("Redo it first");
  expect(await t.query(hedra.get, { id })).toMatchObject({
    status: "failed",
    cost: 0.25,
    error: "failed job",
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await expect(
    t.mutation(hedra.reserve, { ...reservation, name: "other", estimate: 0.5 }),
  ).rejects.toThrow("over the Hedra cap");
});

test("a sent job that fails without a readable price stays held at 125%", async () => {
  const { t, id } = await sent();
  fetchMock.mockResolvedValueOnce(Response.json({ status: "FAILED", error: "failed job" }));
  await t.action(hedra.poll, { id, tries: 0 });
  expect(await t.query(hedra.get, { id })).toMatchObject({ status: "failed", unpriced: true });
  await expect(
    t.mutation(hedra.reserve, { ...reservation, name: "other", estimate: 0.2001 }),
  ).rejects.toThrow("over the Hedra cap");
});

test("an early charge then an unreadable final price keeps the 125% hold", async () => {
  const { t, id } = await sent();
  fetchMock
    .mockResolvedValueOnce(Response.json({ status: "PROCESSING", cost: 0.01 }))
    .mockResolvedValueOnce(
      Response.json({
        status: "COMPLETED",
        cost: "bad",
        outputs: [{ status: "COMPLETED", asset_id: "a", url: file }],
      }),
    )
    .mockResolvedValueOnce(picture());
  await t.action(hedra.poll, { id, tries: 0 });
  await t.action(hedra.poll, { id, tries: 1 });
  expect(await t.query(hedra.get, { id })).toMatchObject({ status: "done", cost: 0.01 });
  await expect(
    t.mutation(hedra.reserve, { ...reservation, name: "other", estimate: 0.2001 }),
  ).rejects.toThrow("over the Hedra cap");
});

test("a readable final price settles the job at its charge", async () => {
  const { t, id } = await sent();
  fetchMock.mockResolvedValueOnce(complete("a")).mockResolvedValueOnce(picture());
  await t.action(hedra.poll, { id, tries: 0 });
  const row = await t.query(hedra.get, { id });
  expect(row).toMatchObject({ status: "done", cost: 0.75 });
  expect(row?.unpriced).toBeUndefined();
  // $0.75 charged leaves $0.25: 1.25 x $0.20 fits.
  expect(
    await t.mutation(hedra.reserve, { ...reservation, name: "other", estimate: 0.2 }),
  ).toMatchObject({ status: "reserved" });
});

test("make stops on an item another run failed while this one waited for its estimate", async () => {
  const t = start();
  fetchMock.mockImplementationOnce(async () => {
    await t.run((ctx) =>
      ctx.db.insert("hedraJobs", {
        ...reservation,
        status: "failed",
        error: "refused",
        idem: "other-run",
      }),
    );
    return Response.json({ estimated_cost: 0.6 });
  });
  await expect(t.action(hedra.make, first)).rejects.toThrow("Redo it first");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("a failed output records its price and error without downloading", async () => {
  const { t, id } = await sent();
  fetchMock.mockResolvedValueOnce(
    Response.json({
      status: "COMPLETED",
      cost: 0.8,
      outputs: [{ status: "FAILED", error: "bad picture" }],
    }),
  );
  await t.action(hedra.poll, { id, tries: 0 });
  expect(await t.query(hedra.get, { id })).toMatchObject({
    status: "failed",
    cost: 0.8,
    error: "bad picture",
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("poll waits five seconds between tries and stops after 25 minutes", async () => {
  const { t, id } = await sent();
  fetchMock.mockImplementation(async () => Response.json({ status: "RUNNING" }));
  await t.action(hedra.poll, { id, tries: 0 });
  // Scheduled in the same transaction that noted the poll, so on the same clock.
  const { polledAt } = (await t.query(hedra.get, { id }))!;
  expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toMatchObject(
    [{ name: "hedra:poll", args: [{ id, tries: 1 }], scheduledTime: polledAt! + 5000 }],
  );
  await expect(t.action(hedra.poll, { id, tries: 300 })).rejects.toThrow("25 minutes");
  expect(await t.query(hedra.get, { id })).toMatchObject({
    status: "failed",
    error: expect.stringContaining("25 minutes"),
  });
});

test("a poll that ends at 25 minutes tells Sentry the last answer Hedra gave", async () => {
  vi.stubEnv("SENTRY_DSN", "https://key@o1.ingest.sentry.io/1");
  const { t, id } = await sent();
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await t.action(hedra.poll, { id, tries: 299 });
  const next = (await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).filter(
    (job) => job.name === "hedra:poll",
  );
  expect(next.map((job) => job.args[0])).toEqual([{ id, tries: 300, status: 403 }]);
  fetchMock.mockResolvedValueOnce(Response.json({ status: "RUNNING" }));
  await expect(t.action(hedra.poll, { id, tries: 300, status: 403 })).rejects.toThrow("25 minutes");
  const reports = (await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect()))
    .filter((job) => job.name === "report:send")
    .map((job) => job.args[0]);
  expect(reports).toEqual([{ step: "hedra job", status: 403 }]);
});

test("a job Hedra says failed tells Sentry", async () => {
  vi.stubEnv("SENTRY_DSN", "https://key@o1.ingest.sentry.io/1");
  const { t, id } = await sent();
  fetchMock.mockResolvedValueOnce(Response.json({ status: "FAILED" }));
  await t.action(hedra.poll, { id, tries: 0 });
  expect(await t.query(hedra.get, { id })).toMatchObject({ status: "failed" });
  const reports = (await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect()))
    .filter((job) => job.name === "report:send")
    .map((job) => job.args[0]);
  expect(reports).toEqual([{ step: "hedra job" }]);
});

test("a late poll from a chain a restart replaced stops, and the new chain goes on", async () => {
  const { t, id } = await sent();
  await t.run((ctx) => ctx.db.patch("hedraJobs", id, { pollChain: 1 }));
  fetchMock.mockImplementation(async () => Response.json({ status: "RUNNING" }));
  await t.action(hedra.poll, { id, tries: 3 });
  const polls = async () =>
    (await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect()))
      .filter((job) => job.name === "hedra:poll")
      .map((job) => job.args[0]);
  expect(await polls()).toEqual([]);
  expect(fetchMock).not.toHaveBeenCalled();
  await t.action(hedra.poll, { id, tries: 3, chain: 1 });
  expect(await polls()).toEqual([{ id, tries: 4, chain: 1 }]);
});

test("a job still running 25 minutes after it was sent times out, however few the tries", async () => {
  const { t, id } = await sent();
  await t.run((ctx) => ctx.db.patch("hedraJobs", id, { sentAt: Date.now() - 26 * 60 * 1000 }));
  fetchMock.mockImplementation(async () => Response.json({ status: "RUNNING" }));
  await expect(t.action(hedra.poll, { id, tries: 40 })).rejects.toThrow("25 minutes");
  expect(await t.query(hedra.get, { id })).toMatchObject({ status: "failed" });
});

test("a poll notes it is alive at most every 30 seconds", async () => {
  const { t, id } = await sent();
  fetchMock.mockImplementation(async () => Response.json({ status: "RUNNING" }));
  // A mutation's clock can run a millisecond or two ahead of the test's frozen one.
  const near = (at: number | undefined, now: number) =>
    expect(Math.abs(at! - now)).toBeLessThan(50);
  await t.action(hedra.poll, { id, tries: 0 });
  const first = (await t.query(hedra.get, { id }))!.polledAt;
  near(first, Date.now());
  vi.setSystemTime(Date.now() + 5000);
  await t.action(hedra.poll, { id, tries: 1 });
  expect((await t.query(hedra.get, { id }))!.polledAt).toBe(first);
  vi.setSystemTime(Date.now() + 30000);
  await t.action(hedra.poll, { id, tries: 2 });
  near((await t.query(hedra.get, { id }))!.polledAt, Date.now());
});

test("advance rethrows the first error before estimating another ready item", async () => {
  const t = start();
  await t.run(async (ctx) => {
    for (const name of [first.name, "barber/1-wrong"])
      await ctx.db.insert("hedraJobs", {
        ...reservation,
        name,
        status: "done",
        assetId: name,
        idem: name,
      });
  });
  const args = { slug: spec.slug };
  expect(await t.query(hedra.ready, args)).toHaveLength(2);
  fetchMock.mockRejectedValueOnce(new Error("estimate failed"));
  await expect(t.action(hedra.advance, args)).rejects.toThrow("estimate failed");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("advance resolves finished pictures and starts every ready item only", async () => {
  const t = start();
  let count = 0;
  fetchMock.mockImplementation(async (url) =>
    String(url).endsWith("/estimate")
      ? Response.json({ estimated_cost: 0.05 })
      : Response.json({ job_id: "job" + ++count }),
  );
  await t.action(hedra.advance, { slug: "barber" });
  expect(count).toBe(1);
  const rows = () => t.run((ctx) => ctx.db.query("hedraJobs").collect());
  const [startRow] = await rows();
  expect(JSON.parse(startRow.input).images).toEqual([{ source: "asset", asset_id: "garden-man" }]);
  await t.run(async (ctx) => {
    await ctx.db.patch("hedraJobs", startRow._id, { status: "done", assetId: "start" });
    await ctx.db.insert("hedraJobs", {
      ...reservation,
      name: "barber/1-wrong",
      status: "done",
      assetId: "wrong",
      idem: "second",
    });
  });
  await t.action(hedra.advance, { slug: "barber" });
  expect(count).toBe(3);
  const inputs = Object.fromEntries((await rows()).map((row) => [row.name, JSON.parse(row.input)]));
  const a = { source: "asset", asset_id: "start" };
  const b = { source: "asset", asset_id: "wrong" };
  expect(inputs["barber/1-right"].images).toEqual([a, b]);
  expect(inputs["barber/clip-1-wrong"]).toMatchObject({ start_image: a, end_image: b });
});

test("one advance runs the full plan through scheduled polls and publishes it", async () => {
  const t = start();
  vi.stubEnv("HEDRA_CAP_USD", "10");
  const submissions = new Set<string>();
  // Each job's file is a clip when the job went to the clip model, and a picture otherwise.
  const clips = new Set<string>();
  fetchMock.mockImplementation(async (url, options) => {
    const at = String(url);
    if (at.startsWith(`${file}?`)) return clips.has(at.slice(file.length + 1)) ? clip() : picture();
    if (at.endsWith("/estimate")) return Response.json({ estimated_cost: 0.5 });
    if (options?.method === "POST") {
      const { idempotency_key, input } = JSON.parse(String(options.body));
      expect(JSON.stringify(input)).not.toContain('"ref"');
      submissions.add(idempotency_key);
      if (at.includes("/models/minimax-")) clips.add(idempotency_key);
      return Response.json({ job_id: idempotency_key });
    }
    const id = at.split("/").pop()!;
    return Response.json({
      status: "COMPLETED",
      cost: "0.75",
      outputs: [{ status: "COMPLETED", url: `${file}?${id}`, asset_id: `asset-${id}` }],
    });
  });
  await t.action(hedra.advance, { slug: spec.slug });
  expect(await t.query(api.hedra.media, { slug: spec.slug })).toBeNull();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const urls = await t.query(api.hedra.media, { slug: spec.slug });
  expect(Object.keys(urls ?? {}).sort()).toEqual(
    planFor(spec)
      .map((item) => item.name)
      .sort(),
  );
  expect(submissions.size).toBe(9);
  expect(clips.size).toBe(4);
});

test("media returns only storage URLs once every plan item is done", async () => {
  const t = start();
  const media = () => t.query(api.hedra.media, { slug: "barber" });
  for (const slug of ["other", "toString", "__proto__"])
    expect(await t.query(api.hedra.media, { slug })).toBeNull();
  expect(await media()).toBeNull();
  const urls: Record<string, string> = {};
  for (const { name } of planFor(spec)) {
    expect(await media()).toBeNull();
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob([name]));
      urls[name] = (await ctx.storage.getUrl(storageId))!;
      await ctx.db.insert("hedraJobs", {
        ...reservation,
        name,
        status: "done",
        storageId,
        idem: name,
      });
    });
  }
  expect(await media()).toEqual(urls);
});

test("redo keeps a failed result and its charge, and the next advance makes it again", async () => {
  const { t, id } = await sent();
  fetchMock.mockResolvedValueOnce(Response.json({ status: "FAILED", cost: "0.25", error: "bad" }));
  await t.action(hedra.poll, { id, tries: 0 });
  expect(await t.mutation(hedra.redo, { name: first.name })).toBe(`${first.name}-old-1`);
  expect(await t.query(hedra.named, { name: first.name })).toBeNull();
  expect(await t.query(hedra.get, { id })).toMatchObject({ status: "failed", cost: 0.25 });
  // The old reservation ($0.60) still counts against the $1 cap.
  await expect(
    t.mutation(hedra.reserve, { ...reservation, name: "other", estimate: 0.41 }),
  ).rejects.toThrow("over the Hedra cap");
  fetchMock.mockImplementation(async (url) =>
    String(url).endsWith("/estimate")
      ? Response.json({ estimated_cost: 0.05 })
      : Response.json({ job_id: "again" }),
  );
  await t.action(hedra.advance, { slug: "barber" });
  expect(await t.query(hedra.named, { name: first.name })).toMatchObject({
    status: "sent",
    jobId: "again",
  });
  const again = await t.query(hedra.named, { name: first.name });
  await t.run((ctx) => ctx.db.patch("hedraJobs", again!._id, { status: "failed" }));
  expect(await t.mutation(hedra.redo, { name: first.name })).toBe(`${first.name}-old-2`);
});

test.each(["reserved", "done"] as const)("redo needs force for a %s row", async (status) => {
  const t = start();
  const { _id: id, name } = await t.mutation(hedra.reserve, reservation);
  await t.run((ctx) => ctx.db.patch("hedraJobs", id, { status }));
  await expect(t.mutation(hedra.redo, { name })).rejects.toThrow();
  expect(await t.mutation(hedra.redo, { name, force: true })).toBe(`${name}-old-1`);
  expect((await t.query(hedra.get, { id }))?.name).toBe(`${name}-old-1`);
});

test("force cannot redo a sent job or a reservation with a job id", async () => {
  const { t, id } = await sent();
  const args = { name: first.name, force: true };
  await expect(t.mutation(hedra.redo, args)).rejects.toThrow("still running");
  await t.run((ctx) => ctx.db.patch("hedraJobs", id, { status: "reserved" }));
  expect(await t.mutation(hedra.claim, { id, name: first.name })).toBeNull();
  await expect(t.mutation(hedra.redo, args)).rejects.toThrow("still running");
});

test("force cannot redo a reservation while a submit holds its lease", async () => {
  const t = start();
  const { _id: id } = await t.mutation(hedra.reserve, reservation);
  expect(await t.mutation(hedra.claim, { id, name: first.name })).toEqual(expect.any(String));
  const args = { name: first.name, force: true };
  // The post may still be on its way to Hedra, so nothing on the dashboard proves it failed.
  await expect(t.mutation(hedra.redo, args)).rejects.toThrow("still running");
  vi.advanceTimersByTime(60000);
  expect(await t.mutation(hedra.redo, args)).toBe(`${first.name}-old-1`);
});

test("a sender cannot claim a row that redo renamed after it read it", async () => {
  const t = start();
  const { _id: id } = await t.mutation(hedra.reserve, reservation);
  await t.mutation(hedra.redo, { name: first.name, force: true });
  expect(await t.mutation(hedra.claim, { id, name: first.name })).toBeNull();
});

test("a retry rechecks the cap after other jobs were charged more", async () => {
  const t = start();
  const reserve = (name: string, estimate: number) =>
    t.mutation(hedra.reserve, { ...reservation, name, estimate });
  const a = await reserve("a", 0.4);
  const b = await reserve("b", 0.4);
  await t.run((ctx) => ctx.db.patch("hedraJobs", a._id, { status: "done", cost: 0.7 }));
  // $0.70 charged plus 1.25 x $0.40 held is $1.20, over the $1 cap.
  await expect(t.mutation(hedra.claim, { id: b._id, name: "b" })).rejects.toThrow(
    "over the Hedra cap",
  );
});

test("a late error from an old lease leaves a newer sender's lease alone", async () => {
  const t = start();
  const { _id: id } = await t.mutation(hedra.reserve, reservation);
  const old = await t.mutation(hedra.claim, { id, name: first.name });
  vi.advanceTimersByTime(60000);
  const current = await t.mutation(hedra.claim, { id, name: first.name });
  expect(current).toEqual(expect.any(String));
  expect(current).not.toBe(old);
  await t.mutation(hedra.submitError, { id, error: "late", refused: false, lease: old! });
  const row = await t.query(hedra.get, { id });
  expect(row).toMatchObject({ lease: current, submittingUntil: Date.now() + 60000 });
  expect(row?.error).toBeUndefined();
});

test("redo refuses a job that is still running or unknown", async () => {
  const { t } = await sent();
  await expect(t.mutation(hedra.redo, { name: first.name })).rejects.toThrow("still running");
  await expect(t.mutation(hedra.redo, { name: "barber/9-nothing" })).rejects.toThrow(
    "not in the ledger",
  );
});

test("advance never has two Hedra submissions in flight", async () => {
  // Real timers, so each fake call takes long enough for a second one to overlap it.
  vi.useRealTimers();
  vi.stubEnv("HEDRA_CAP_USD", "10");
  const t = start();
  await t.run(async (ctx) => {
    for (const name of ["barber/0-start", "barber/1-wrong", "barber/1-right", "barber/2-wrong"])
      await ctx.db.insert("hedraJobs", {
        ...reservation,
        name,
        status: "done",
        assetId: name,
        idem: name,
      });
  });
  let open = 0;
  let most = 0;
  let posts = 0;
  fetchMock.mockImplementation(async (url, options) => {
    // Status checks are scheduled separately and may overlap; here they end the job at once.
    if (options?.method !== "POST") return Response.json({ status: "FAILED", error: "test" });
    posts++;
    most = Math.max(most, ++open);
    await new Promise((done) => setTimeout(done, 5));
    open--;
    return String(url).endsWith("/estimate")
      ? Response.json({ estimated_cost: 0.05 })
      : Response.json({ job_id: "job" });
  });
  await t.action(hedra.advance, { slug: "barber" });
  await t.finishInProgressScheduledFunctions();
  // 2-right and the three clips whose pictures exist were ready: an estimate and a submit each.
  expect(posts).toBe(8);
  expect(most).toBe(1);
});
