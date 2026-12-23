import { statSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { MIN_MEDIA_BYTES } from "../convex/hedra";
import { JOBS } from "../jobs";
import { clipFile, pictureFile } from "./assets";
import { LEDGER, dollars, isClip, isRedo, readLedger, shotsFor, totals } from "./ledger";

/** Every picture and clip in `public/clips`, as the browser asks for it. */
const onDisk = Object.keys(import.meta.glob("../public/clips/**/*.{webp,mp4}", { query: "?url" }))
  .map((path) => path.replace(/^\.\.\/public/, ""))
  .sort();

test("every real picture and clip is far longer than the shortest download the backend keeps", () => {
  expect(onDisk.length).toBeGreaterThanOrEqual(63);
  for (const path of onDisk)
    expect(statSync(`public${path}`).size).toBeGreaterThan(9 * MIN_MEDIA_BYTES);
});

describe("how he was made", () => {
  // Measured: the sum of the cost Hedra reported for each of its jobs (scripts/out/ledger.json).
  test("the numbers at the top of the page", () => {
    const sum = totals(LEDGER);
    expect(sum.jobs).toBe(65);
    expect(dollars(sum.dollars)).toBe("$8.18");
    expect(sum.pictures).toBe(34);
    expect(sum.clips).toBe(31);
    expect(sum.madeAgain).toBe(2);
    expect(sum.pictureModels).toEqual(["nano-banana-3"]);
    expect(sum.clipModels).toEqual(["minimax-h3-max-turbo"]);
  });

  test("every picture and clip on disk has its Hedra job, and every job but a redo has its file", () => {
    const scripted = JOBS.filter((job) => !job.media);
    const shots = scripted.flatMap((job) => shotsFor(job, LEDGER));
    const shown = shots.flatMap((shot) => [shot.picture, ...(shot.clip ? [shot.clip] : [])]).sort();
    expect(shown).toEqual(onDisk);
    // Each shot names two ledger entries (one for the start), and those plus the redos are all of it.
    const used = shots.length * 2 - scripted.length;
    const redos = Object.keys(LEDGER).filter(isRedo).length;
    expect(used + redos).toBe(Object.keys(LEDGER).length);
  });

  test("the shot paths are the ones the visit plays", () => {
    const [garden] = JOBS;
    const [start, firstWrong] = shotsFor(garden, LEDGER);
    expect(start.picture).toBe(pictureFile(garden, "start"));
    expect(start.clip).toBeUndefined();
    expect(firstWrong.clip).toBe(clipFile(garden, `${garden.steps[0].key}-wrong`));
    expect(firstWrong.words).toBe(garden.steps[0].seen);
  });

  // The page says each clip starts on one picture and ends on the next. This is what makes it true.
  test("each clip starts on the picture before it and ends on its own picture", () => {
    type Sent = { asset_id: string; input: { start_image?: Ref; end_image?: Ref } };
    type Ref = { asset_id: string };
    const raw = Object.values(
      import.meta.glob("../scripts/out/ledger.json", { eager: true, import: "default" }),
    )[0] as Record<string, Sent>;
    for (const job of JOBS) {
      if (job.media) continue;
      const at = (name: string) => (job.slug === "garden" ? name : `${job.slug}/${name}`);
      let before = raw[at("0-start")].asset_id;
      for (const step of job.steps) {
        for (const how of ["wrong", "right"]) {
          const clip = raw[at(`clip-${step.key}-${how}`)].input;
          const picture = raw[at(`${step.key}-${how}`)].asset_id;
          expect([
            job.slug,
            step.key,
            how,
            clip.start_image?.asset_id,
            clip.end_image?.asset_id,
          ]).toEqual([job.slug, step.key, how, before, picture]);
          before = picture;
        }
      }
    }
  });

  test("a clip is named clip- after its folder, and a redo ends in -old", () => {
    expect(isClip("clip-1-dig-wrong")).toBe(true);
    expect(isClip("bread/clip-1-flour-wrong")).toBe(true);
    expect(isClip("bread/1-flour-wrong")).toBe(false);
    expect(isRedo("4-water-right-old")).toBe(true);
    expect(isRedo("fence/clip-5-finish-right-old-1")).toBe(true);
    expect(isRedo("4-water-right")).toBe(false);
  });

  test("a ledger entry without a cost is refused, not shown as free", () => {
    expect(() =>
      readLedger({ "0-start": { model: "nano-banana-3", cost: null, seconds: 9 } }),
    ).toThrow("Hedra job 0-start has no model, cost or time in the ledger.");
    expect(() => readLedger(null)).toThrow();
  });
});
