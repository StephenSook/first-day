// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";

const checker = resolve("scripts/check-claims.mjs");
const run = (cwd: string, ...args: string[]) =>
  spawnSync(process.execPath, [checker, ...args], { cwd, encoding: "utf8" });

// CI runs the unit tests separately from the local npm run check chain.
test("the published claims match the working tree", () => {
  const result = run(process.cwd());
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toMatch(/PASS \d+ claims checked/);
});

test("the selftest exercises both outcomes", () => {
  const result = run(process.cwd(), "--selftest");
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("PASS selftest");
});

function fixture(count = 10) {
  return Array.from({ length: count }, (_, i) => ({
    id: `example-${i}`,
    text: "a.b",
    docs: ["first", "second"],
    evidence: [{ file: "source", pattern: "value = [0-9]+" }],
  }));
}

function check(claims: ReturnType<typeof fixture>) {
  const cwd = mkdtempSync(join(tmpdir(), "claims-test-"));
  try {
    mkdirSync(`${cwd}/scripts`);
    writeFileSync(`${cwd}/scripts/claims.json`, JSON.stringify(claims));
    writeFileSync(`${cwd}/first`, "axb");
    writeFileSync(`${cwd}/second`, "a.b and cxd, wrapped\n   over  lines");
    writeFileSync(`${cwd}/source`, "const value = 42;");
    return run(cwd);
  } finally {
    rmSync(cwd, { recursive: true });
  }
}

test("accepts an exact substring in any listed document and enforces the count floor", () => {
  expect(check(fixture()).status).toBe(0);
  const result = check(fixture(9));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("at least 10");
});

test("a claim rewrapped or padded in the document still matches, but other words do not", () => {
  const claims = fixture();
  claims[0].text = "wrapped over lines";
  claims[1].text = "wrapped under lines";
  const result = check(claims);
  expect(result.stderr).not.toContain(claims[0].id);
  expect(result.stderr).toContain(claims[1].id);
});

test("reports all claims with missing literal text, bad evidence or unreadable files", () => {
  const claims = fixture();
  claims[0].text = "c.d";
  claims[1].evidence.push({ file: "source", pattern: "value = 43" });
  claims[2].evidence[0].pattern = "[";
  claims[3].evidence[0].file = "missing";
  claims[4].evidence = [];
  claims[5].docs = ["missing"];
  const result = check(claims);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain("10 claims checked");
  for (const claim of claims.slice(0, 6)) expect(result.stderr).toContain(claim.id);
  expect(result.stderr).not.toContain(claims[6].id);
});
