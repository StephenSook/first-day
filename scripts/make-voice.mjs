// Makes his lines with AssemblyAI text to speech, once each. Run by hand after a line changes:
//   ASSEMBLYAI_API_KEY=... node scripts/make-voice.mjs
// The app plays the files in public/voice and never asks for speech while somebody is visiting.
import { readFileSync, writeFileSync } from "node:fs";

const key = process.env.ASSEMBLYAI_API_KEY;
if (!key) throw new Error("ASSEMBLYAI_API_KEY is not set.");

const lines = new Map([
  ["write", "Right, let me write that down."],
  ["look", "Let me have another look."],
  ["which", "Got that. So which bit do I change?"],
]);
const job = readFileSync("convex/jobs/garden.ts", "utf8");
for (const [, step, rest] of job.matchAll(/key: "([^"]+)",(.*?)taps:/gs)) {
  for (const when of ["doing", "learned"]) {
    lines.set(`${step}-${when}`, rest.match(new RegExp(`${when}: "([^"]+)"`))[1]);
  }
}

for (const [name, text] of lines) {
  const answer = await fetch("https://tts.us.assemblyai.com/v1/speech", {
    method: "POST",
    headers: { Authorization: key, "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      voice_id: "aai-george",
      stream: false,
      encoding: "mp3",
      bit_rate: 64000,
    }),
  });
  if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
  writeFileSync(`public/voice/${name}.mp3`, Buffer.from(await answer.arrayBuffer()));
  console.log(name, text);
}
