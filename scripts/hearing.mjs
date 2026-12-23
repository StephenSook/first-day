// Asks AssemblyAI's LLM Gateway about every held-out sentence, with the question he asks
// (`hearingRequest` in convex/listen.ts), and writes the verdicts to tests/convex/hearing.fixture.json.
//   ASSEMBLYAI_API_KEY=... npx tsx scripts/hearing.mjs           asks all 750 and writes the file
//   ASSEMBLYAI_API_KEY=... npx tsx scripts/hearing.mjs --check 8 asks 8, compares, writes nothing
// Each question is paid for. It asks two at a time, because six at a time was refused (HTTP 429).
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { hearingRequest, verdictOf } from "../convex/listen.ts";
import { jobFor } from "../jobs/index.ts";

const GATEWAY = "https://llm-gateway.assemblyai.com/v1/chat/completions";
const HERE = new URL("../tests/convex/", import.meta.url);
const OUT = new URL("hearing.fixture.json", HERE);
const key = process.env.ASSEMBLYAI_API_KEY?.trim();
if (!key) throw new Error("ASSEMBLYAI_API_KEY is not set.");
// Check mode is its own flag, so a bad count can never turn a check into a full paid run.
const args = process.argv.slice(2);
const checking = args[0] === "--check";
if (args.length > (checking ? 2 : 0)) throw new Error("Use no arguments, or --check <count>.");

const faucet = JSON.parse(readFileSync(new URL("faucet.fixture.json", HERE), "utf8"));
const rows = ["garden", "bread", "fence", "faucet"].flatMap((slug) => {
  const job = slug === "faucet" ? faucet : jobFor(slug);
  const table = readFileSync(new URL(`heldout-${slug}.fixture.tsv`, HERE), "utf8");
  return table
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => {
      const [stepKey, words] = line.split("\t");
      const step = job.steps.find((s) => s.key === stepKey);
      return { job: slug, key: stepKey, words, question: hearingRequest(job.task, step, words) };
    });
});

async function ask(question) {
  for (let tries = 0; tries < 6; tries++) {
    const answer = await fetch(GATEWAY, {
      method: "POST",
      headers: { Authorization: key, "Content-Type": "application/json" },
      body: JSON.stringify(question),
    });
    if (answer.status === 429) {
      await new Promise((done) => setTimeout(done, 2000 * 2 ** tries));
      continue;
    }
    if (!answer.ok) throw new Error(`The gateway answered HTTP ${answer.status}.`);
    const verdict = verdictOf(await answer.json());
    if (verdict === undefined) throw new Error("The gateway answered neither yes nor no.");
    return verdict;
  }
  throw new Error("The gateway kept answering HTTP 429.");
}

const count = checking ? Number(args[1] ?? 8) : rows.length;
if (!Number.isInteger(count) || count < 1 || count > rows.length) {
  throw new Error(`The count must be a whole number from 1 to ${rows.length}.`);
}
const todo = checking
  ? rows.filter((_, i) => i % Math.floor(rows.length / count) === 0).slice(0, count)
  : rows;
const verdicts = new Array(todo.length);
let next = 0;
const worker = async () => {
  while (next < todo.length) {
    const i = next++;
    verdicts[i] = await ask(todo[i].question);
  }
};
await Promise.all([worker(), worker()]);

if (checking) {
  const kept = new Map(
    JSON.parse(readFileSync(OUT, "utf8")).verdicts.map((v) => [
      JSON.stringify([v.job, v.key, v.words]),
      v.yes,
    ]),
  );
  const differ = todo.filter(
    (r, i) => kept.get(JSON.stringify([r.job, r.key, r.words])) !== verdicts[i],
  );
  console.log(`Asked ${todo.length}. ${differ.length} differ from the file.`);
  process.exit(differ.length ? 1 : 0);
}

// The questions, each led by its length, so the test can tell they are the ones he asks now.
const sum = createHash("sha256");
for (const { question } of rows)
  for (const part of [question.model, ...question.messages.map((m) => m.content)]) {
    const bytes = Buffer.from(part, "utf8");
    const size = Buffer.alloc(8);
    size.writeBigUInt64BE(BigInt(bytes.length));
    sum.update(size).update(bytes);
  }
const file = {
  model: rows[0].question.model,
  asked: new Date().toISOString().slice(0, 10),
  questions_sha256: sum.digest("hex"),
  verdicts: rows.map((r, i) => ({ job: r.job, key: r.key, words: r.words, yes: verdicts[i] })),
};
writeFileSync(OUT, JSON.stringify(file, null, 1) + "\n");
console.log(`Asked ${rows.length}. ${verdicts.filter(Boolean).length} were corrections.`);
