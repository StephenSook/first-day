// Fails when a tracked or new text file holds an em dash or an en dash.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\n")
  .filter(
    (f) =>
      /\.(ts|tsx|css|html|md|json|mjs|js|yml|svg|tsv|py|sh)$/.test(f) &&
      !f.includes("package-lock"),
  );
if (files.length < 20)
  throw new Error(`Only ${files.length} files found. The check looked at nothing.`);
const bad = files.filter((f) => /[\u2013\u2014]/.test(readFileSync(f, "utf8")));
console.log(`${files.length} files checked.`);
if (bad.length) {
  console.error(`Dashes found in:\n${bad.join("\n")}`);
  process.exit(1);
}
