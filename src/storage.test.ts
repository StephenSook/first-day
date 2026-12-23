import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";

// work.sweep deletes stored files more than a day old that no Hedra row points at. That is safe
// only while hedra.ts is the one place that stores files. Components keep their own files apart.
test("only hedra.ts stores files, so the nightly sweep never deletes anything else's", () => {
  const files = readdirSync("convex", { recursive: true, encoding: "utf8" }).filter(
    (name) => /\.tsx?$/.test(name) && !name.startsWith("_generated"),
  );
  const writers = files.filter((name) =>
    /storage\.(store|generateUploadUrl)\(/.test(readFileSync(`convex/${name}`, "utf8")),
  );
  expect(files.length).toBeGreaterThan(10);
  expect(writers).toEqual(["hedra.ts"]);
});
