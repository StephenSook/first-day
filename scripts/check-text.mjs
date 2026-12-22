// Fails when a tracked or new text file holds an em dash or an en dash, or when anything people
// read tells them they were not understood or mocks them. He is the clumsy one, never them.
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

// What the visit shows and says: the jobs and the app, not the tests.
const shown = files.filter((f) => /^(jobs|src)\/.*\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
if (shown.length < 10)
  throw new Error(`Only ${shown.length} app files found. The tone check looked at nothing.`);
const unkind =
  /\b(did ?n'?t|did not|could ?n'?t|could not|can ?n?'?t|cannot|can not|do ?n'?t|do not) (quite |really )?(understand|catch)\b|\bnot understood\b|\bsay (that|it) again\b|\bspeak (more )?clearly\b|\bwrong answer\b|\byou('re| are) wrong\b|\bincorrect\b|\btry harder\b/gi;
// One sentence can run over several lines of code, with JSX spaces and curly apostrophes.
const flat = (text) =>
  text
    .replace(/\{\s*(" "|' '|` `)\s*\}/g, " ")
    .replace(/&(apos|lsquo|rsquo|#0*39|#0*821[67]|#x0*27|#x0*201[89]);/gi, "'")
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/\s+/g, " ");
const harsh = shown.flatMap((f) =>
  [...flat(readFileSync(f, "utf8")).matchAll(unkind)].map((found) => `${f}: "${found[0]}"`),
);
console.log(`${shown.length} app files checked for tone.`);
if (harsh.length) {
  console.error(
    `Words that tell somebody they were not understood, or mock them:\n${harsh.join("\n")}`,
  );
  process.exit(1);
}
