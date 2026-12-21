import { describe, expect, test } from "vitest";
import { JOBS } from "../jobs";
import { bread } from "../jobs/bread";
import { clipFile, pictureFile, SHARED, voiceFile } from "./assets";

/** Every picture, clip and recording in `public`, as the browser asks for it. */
const onDisk = Object.keys(
  import.meta.glob(["../public/clips/**/*", "../public/voice/**/*"], { query: "?url" }),
)
  .map((path) => path.replace(/^\.\.\/public/, ""))
  .sort();

/** Every file the app asks for while it runs a job, from the first picture to his last line. */
const wanted = JOBS.flatMap((job) => [
  pictureFile(job, "start"),
  ...job.steps.flatMap(({ key }) => [
    ...["wrong", "right"].flatMap((how) => [
      clipFile(job, `${key}-${how}`),
      pictureFile(job, `${key}-${how}`),
    ]),
    voiceFile(job, `${key}-doing`),
    voiceFile(job, `${key}-learned`),
  ]),
  ...SHARED.map((line) => voiceFile(job, line)),
]);

describe("pictures, clips and his voice", () => {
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
});
