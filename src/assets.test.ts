import { describe, expect, test } from "vitest";
import { JOBS } from "../jobs";
import { bread } from "../jobs/bread";
import type { Job } from "../jobs/types";
import { clipFile, pictureFile, SHARED, voiceFile, type Line } from "./assets";

/** Every picture, clip and recording in `public`, as the browser asks for it. */
const onDisk = Object.keys(
  import.meta.glob(["../public/clips/**/*", "../public/voice/**/*"], { query: "?url" }),
)
  .map((path) => path.replace(/^\.\.\/public/, ""))
  .sort();

/** His recording of a line. Each of his own jobs has every one. */
function recorded(job: Job, line: Line) {
  const file = voiceFile(job, line);
  if (!file) throw new Error(`${job.slug} has no recording of ${line}`);
  return file;
}

/** Every file the app asks for while it runs a job, from the first picture to his last line. */
const wanted = JOBS.flatMap((job) => [
  ...(job.media ? [] : [pictureFile(job, "start")]),
  ...job.steps.flatMap(({ key }) => [
    ...(job.media
      ? []
      : ["wrong", "right"].flatMap((how) => [
          clipFile(job, `${key}-${how}`),
          pictureFile(job, `${key}-${how}`),
        ])),
    recorded(job, `${key}-doing`),
    recorded(job, `${key}-learned`),
  ]),
  ...SHARED.map((line) => recorded(job, line)),
]);

describe("pictures, clips and his voice", () => {
  test("storage uses the plan names for pictures and clips and leaves voice files alone", () => {
    const job = {
      ...bread,
      media: {
        "bread/0-start": "https://storage.test/first",
        "bread/1-flour-wrong": "https://storage.test/picture",
        "bread/clip-1-flour-wrong": "https://storage.test/clip",
      },
    };
    expect(pictureFile(job, "start")).toBe("https://storage.test/first");
    expect(pictureFile(job, "1-flour-wrong")).toBe("https://storage.test/picture");
    expect(clipFile(job, "1-flour-wrong")).toBe("https://storage.test/clip");
    expect(voiceFile(job, "1-flour-doing")).toBe("/voice/bread/1-flour-doing.mp3");
  });

  test("every file the app asks for, for every job, is there", () => {
    expect(wanted.filter((file) => !onDisk.includes(file))).toEqual([]);
  });

  test("and there are no others", () => {
    // Three jobs of 31 files each, and the three lines he says in every job.
    expect(onDisk).toHaveLength(96);
    expect(onDisk).toEqual([...new Set(wanted)].sort());
  });

  test("each job has its own folder, and the shared lines have none", () => {
    expect(pictureFile(bread, "start")).toBe("/clips/bread/start.webp");
    expect(clipFile(bread, "1-flour-wrong")).toBe("/clips/bread/1-flour-wrong.mp4");
    expect(voiceFile(bread, "1-flour-doing")).toBe("/voice/bread/1-flour-doing.mp3");
    expect(voiceFile(bread, "write")).toBe("/voice/write.mp3");
  });

  test("a family's job has no recordings of its own, only the lines from every job", () => {
    const made = { ...bread, slug: "made-abcdefghijklmnopqrst" };
    expect(voiceFile(made, "1-flour-doing")).toBeUndefined();
    expect(voiceFile(made, "1-flour-learned")).toBeUndefined();
    expect(voiceFile(made, "which")).toBe("/voice/which.mp3");
  });
});
