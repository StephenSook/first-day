import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { money, planFor } from "../../convex/hedra";
import { specs, type LookSpec } from "../../convex/hedraSpecs";
import schema from "../../convex/schema";
import { modules } from "./test.setup";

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
  test.each(["estimated_cost", "cost", "amount", "price", "total", "balance", "available"])(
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
    await expect(reserve(0.41)).rejects.toThrow("over the Hedra cap");
    await t.run((ctx) => ctx.db.patch("hedraJobs", row._id, { status: "failed", cost: 0.75 }));
    await expect(reserve(0.26)).rejects.toThrow("over the Hedra cap");
    expect(await reserve(0.25)).toMatchObject({ status: "reserved" });
  });

  test("allows the exact decimal limit, with no extra fraction of a cent", async () => {
    vi.stubEnv("HEDRA_CAP_USD", "0.3");
    const t = start();
    const reserve = (name: string, estimate: number) =>
      t.mutation(hedra.reserve, { ...reservation, name, estimate });
    await reserve("a", 0.1);
    await reserve("b", 0.2);
    await expect(reserve("c", 0.000001)).rejects.toThrow("over the Hedra cap");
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

test("a lost reply reuses the saved submission, and a known job id prevents a second job", async () => {
  const t = start();
  fetchMock
    .mockResolvedValueOnce(Response.json({ estimated_cost: 0.6 }))
    .mockRejectedValueOnce(new Error("lost reply"))
    .mockResolvedValueOnce(Response.json({ job_id: "job1" }));
  await expect(t.action(hedra.make, first)).rejects.toThrow("lost reply");
  const row = await t.query(hedra.named, { name: first.name });
  expect(row).toMatchObject({ ...reservation, status: "reserved" });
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

async function sent() {
  const t = start();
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

test("poll stores the file, keeps the key on Hedra and advances once", async () => {
  const { t, id } = await sent();
  fetchMock
    .mockResolvedValueOnce(complete("asset1"))
    .mockResolvedValueOnce(new Response("picture"));
  await t.action(hedra.poll, { id, tries: 0 });
  const row = await t.query(hedra.get, { id });
  expect(row).toMatchObject({
    status: "done",
    cost: 0.75,
    assetId: "asset1",
    doneAt: expect.any(Number),
  });
  expect(await t.run(async (ctx) => (await ctx.storage.get(row!.storageId!))?.text())).toBe(
    "picture",
  );
  await t.action(hedra.poll, { id, tries: 1 });
  await t.action(hedra.make, first);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const [job, download] = fetchMock.mock.calls;
  expect(job[0]).toBe(base + "/jobs/job1");
  expect(job[1]?.method).toBe("GET");
  expect(new Headers(job[1]?.headers).get("Authorization")).toBe("Key test-key");
  expect(download[0]).toBe(file);
  expect(new Headers(download[1]?.headers).has("Authorization")).toBe(false);
  expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toMatchObject(
    [{ name: "hedra:advance", args: [{ slug: "barber" }] }],
  );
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
  await t.action(hedra.make, first);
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
  expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toMatchObject(
    [{ name: "hedra:poll", args: [{ id, tries: 1 }], scheduledTime: Date.now() + 5000 }],
  );
  await expect(t.action(hedra.poll, { id, tries: 300 })).rejects.toThrow("25 minutes");
  expect(await t.query(hedra.get, { id })).toMatchObject({
    status: "failed",
    error: expect.stringContaining("25 minutes"),
  });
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
  fetchMock.mockImplementation(async (url, options) => {
    if (url === file) return new Response("media");
    if (String(url).endsWith("/estimate")) return Response.json({ estimated_cost: 0.5 });
    if (options?.method === "POST") {
      const { idempotency_key, input } = JSON.parse(String(options.body));
      expect(JSON.stringify(input)).not.toContain('"ref"');
      submissions.add(idempotency_key);
      return Response.json({ job_id: idempotency_key });
    }
    return complete("asset-" + String(url).split("/").pop());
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
