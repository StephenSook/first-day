import { describe, expect, test } from "vitest";
import { garden } from "../convex/jobs/garden";

const files = Object.keys(import.meta.glob("../public/voice/*.mp3", { query: "?url" }))
  .map((path) => path.split("/").pop()!.replace(".mp3", ""))
  .sort();

describe("his voice", () => {
  test("has one recording for every line he says, and no others", () => {
    const lines = garden.steps.flatMap(({ key }) => [`${key}-doing`, `${key}-learned`]);
    expect(files).toEqual([...lines, "look", "which", "write"].sort());
  });
});
