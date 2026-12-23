// Fails when a tracked or new text file holds an em dash or an en dash, or when anything people
// read tells them they were not understood or mocks them. He is the clumsy one, never them.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";

// Every file but the pictures, clips, voice lines and the lockfile: YAML, dotfiles such as
// .editorconfig and .env.example, and files with no extension such as LICENSE are text too.
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\n")
  .filter(
    (f) =>
      f &&
      !/\.(webp|png|jpe?g|gif|mp4|mp3|ico|woff2?)$/i.test(f) &&
      !f.includes("package-lock") &&
      lstatSync(f).isFile(),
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

// The judges' scanner reads only the first 12,000 characters of hackathon.md, so the whole log
// must fit in them.
const LOG_LIMIT = 12000;
const log = [...readFileSync("hackathon.md", "utf8")].length;
console.log(`hackathon.md is ${log} of ${LOG_LIMIT} characters.`);
if (log > LOG_LIMIT) {
  console.error(`hackathon.md is ${log - LOG_LIMIT} characters past what the scanner reads.`);
  process.exit(1);
}
