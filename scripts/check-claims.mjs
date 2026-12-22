import { readFileSync } from "node:fs";

const nonempty = (value) => typeof value === "string" && value.trim().length > 0;
// Rewrapping a paragraph or padding a table changes no claim, so runs of white space count as one.
const flat = (value) => value.replace(/\s+/g, " ");

// One document is enough, but every piece of evidence must match.
function checkClaim(claim, read) {
  const { text, docs, evidence } = claim;
  const errors = [];
  if (!nonempty(text) || !Array.isArray(docs) || !docs.length || !docs.every(nonempty)) {
    errors.push("expected text and document paths");
  } else if (!docs.some((file) => flat(read(file) ?? "").includes(flat(text)))) {
    errors.push(`missing ${JSON.stringify(text)} in ${docs.join(", ")}`);
  }

  if (!Array.isArray(evidence) || !evidence.length) return [...errors, "missing evidence"];
  for (const entry of evidence) {
    const { file, pattern } = entry ?? {};
    if (!nonempty(file) || !nonempty(pattern)) {
      errors.push("expected an evidence file and pattern");
      continue;
    }
    const source = read(file);
    if (source === undefined) {
      errors.push(`cannot read ${file}`);
      continue;
    }
    try {
      if (!new RegExp(pattern).test(source)) errors.push(`${file} does not match /${pattern}/`);
    } catch (error) {
      errors.push(`${file} ${error.message}`);
    }
  }
  return errors;
}

function selftest() {
  const files = new Map([
    ["doc", "Wait a minute."],
    ["code", "const MINUTE = 60;"],
  ]);
  const check = (pattern) =>
    checkClaim(
      { id: "minute", text: "a minute", docs: ["doc"], evidence: [{ file: "code", pattern }] },
      (file) => files.get(file),
    );
  const bad = check("(?!)");
  const good = check("MINUTE = 60;");
  if (bad.length !== 1 || !bad[0].includes("does not match") || good.length !== 0) {
    throw new Error("FAIL selftest expected one evidence failure and one success.");
  }
  console.log(
    "PASS selftest (2 claims checked, rejected bad evidence and accepted good evidence).",
  );
}

function run() {
  const claims = JSON.parse(readFileSync("scripts/claims.json", "utf8"));
  if (!Array.isArray(claims)) throw new Error("Expected a claims array.");
  const files = new Map();
  function read(file) {
    if (!files.has(file)) {
      try {
        files.set(file, readFileSync(file, "utf8"));
      } catch {
        files.set(file, undefined);
      }
    }
    return files.get(file);
  }

  const ids = new Set();
  const errors = [];
  if (claims.length < 10) errors.push("Expected at least 10 claims.");
  for (const [index, claim] of claims.entries()) {
    const id = claim?.id;
    if (!nonempty(id)) {
      errors.push(`Claim #${index + 1} needs an id.`);
      continue;
    }
    if (ids.has(id)) errors.push(`Duplicate claim id ${id}`);
    ids.add(id);
    for (const error of checkClaim(claim, read)) errors.push(`${id}: ${error}`);
  }
  for (const error of errors) console.error(error);
  console.log(`${errors.length ? "FAIL" : "PASS"} ${claims.length} claims checked.`);
  if (errors.length) process.exitCode = 1;
}

try {
  if (process.argv.includes("--selftest")) selftest();
  else run();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
