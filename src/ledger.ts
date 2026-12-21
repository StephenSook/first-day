import type { Job } from "../jobs/types";
import { clipFile, pictureFile } from "./assets";

/** One Hedra job, as `scripts/make_clips.py` wrote it down when Hedra said it was done. */
export type Entry = {
  model: string;
  /** Dollars, from the `cost` in Hedra's own reply to `GET /v3/jobs/{id}`. */
  cost: number;
  /** From sending the job to seeing it done. */
  seconds: number;
};

export type Ledger = Record<string, Entry>;

/** Checks every entry has what the page shows, so a broken ledger fails here and not on the page. */
export function readLedger(raw: unknown): Ledger {
  if (!raw || typeof raw !== "object") throw new Error("The Hedra ledger is not a list of jobs.");
  const ledger: Ledger = {};
  for (const [name, entry] of Object.entries(raw as Record<string, Record<string, unknown>>)) {
    const { model, cost, seconds } = entry;
    if (typeof model !== "string" || typeof cost !== "number" || typeof seconds !== "number") {
      throw new Error(`Hedra job ${name} has no model, cost or time in the ledger.`);
    }
    ledger[name] = { model, cost, seconds };
  }
  return ledger;
}

/** The ledger the clip script keeps. It is in the repo, so the page and its tests read the same one. */
export const LEDGER = readLedger(
  Object.values(
    import.meta.glob("../scripts/out/ledger.json", { eager: true, import: "default" }),
  )[0],
);

/** A clip's ledger name starts with "clip-", after the job's folder if it has one. */
export const isClip = (name: string) => name.split("/").pop()!.startsWith("clip-");

/** A job made again keeps its first try in the ledger as "<name>-old" or "<name>-old-2". */
export const isRedo = (name: string) => /-old(-\d+)?$/.test(name);

/** The garden came first, so its ledger names have no folder in front. */
const entryName = (job: Job, file: string) =>
  job.slug === "garden" ? file : `${job.slug}/${file}`;

function entry(ledger: Ledger, name: string) {
  const found = ledger[name];
  if (!found) throw new Error(`The Hedra ledger has no ${name}.`);
  return found;
}

/** One picture on the page, the clip that ends on it, and what Hedra charged for each. */
export type Shot = {
  name: string;
  words: string;
  picture: string;
  pictureMade: Entry;
  clip?: string;
  clipMade?: Entry;
};

/** A job's first picture, then each step done wrong and done right, in the order he does them. */
export function shotsFor(job: Job, ledger: Ledger): Shot[] {
  const start: Shot = {
    name: "start",
    words: "Before he starts.",
    picture: pictureFile(job, "start"),
    pictureMade: entry(ledger, entryName(job, "0-start")),
  };
  return [
    start,
    ...job.steps.flatMap((step) =>
      (["wrong", "right"] as const).map((how) => {
        const name = `${step.key}-${how}`;
        return {
          name,
          words: how === "wrong" ? step.seen : step.fixed,
          picture: pictureFile(job, name),
          pictureMade: entry(ledger, entryName(job, name)),
          clip: clipFile(job, name),
          clipMade: entry(ledger, entryName(job, `clip-${name}`)),
        };
      }),
    ),
  ];
}

/** The numbers at the top of the page. Every job counts, the ones made again too. */
export function totals(ledger: Ledger) {
  const names = Object.keys(ledger);
  const models = (clips: boolean) => [
    ...new Set(names.filter((n) => isClip(n) === clips).map((n) => ledger[n].model)),
  ];
  return {
    jobs: names.length,
    dollars: names.reduce((sum, n) => sum + ledger[n].cost, 0),
    pictures: names.filter((n) => !isClip(n)).length,
    clips: names.filter(isClip).length,
    pictureModels: models(false),
    clipModels: models(true),
    madeAgain: names.filter(isRedo).length,
  };
}

export const dollars = (amount: number) => `$${amount.toFixed(2)}`;
