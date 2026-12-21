// Makes his lines with AssemblyAI text to speech, once each. Run by hand after a line changes:
//   ASSEMBLYAI_API_KEY=... node scripts/make-voice.mjs bread    one job's lines, into public/voice/bread
//   ASSEMBLYAI_API_KEY=... node scripts/make-voice.mjs shared   the three lines he says in every job
// Add --dry to print the lines and stop before asking for any speech.
// The app plays the files in public/voice and never asks for speech while somebody is visiting.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [name = "", ...flags] = process.argv.slice(2);

const SHARED = new Map([
  ["write", "Right, let me write that down."],
  ["look", "Let me have another look."],
  ["which", "Got that. So which bit do I change?"],
]);

/** A job's ten lines: what he says while he gets each step wrong, and once he has it right. */
function jobLines(slug) {
  const file = `jobs/${slug}.ts`;
  if (!/^[a-z]+$/.test(slug) || ["index", "types"].includes(slug) || !existsSync(file)) {
    throw new Error(
      `Name a job in jobs/ or "shared", for example: node scripts/make-voice.mjs bread`,
    );
  }
  const lines = new Map();
  for (const [, step, rest] of readFileSync(file, "utf8").matchAll(/key: "([^"]+)",(.*?)taps:/gs)) {
    for (const when of ["doing", "learned"]) {
      const said = rest.match(new RegExp(`${when}:\\s*"([^"]+)"`));
      if (!said) throw new Error(`${file}: no ${when} line for ${step}. Nothing was made.`);
      lines.set(`${step}-${when}`, said[1]);
    }
  }
  if (lines.size !== 10) throw new Error(`${file}: ${lines.size} lines, not 10. Nothing was made.`);
  return lines;
}

const lines = name === "shared" ? SHARED : jobLines(name);
const folder = name === "shared" ? "public/voice" : `public/voice/${name}`;
for (const [line, text] of lines) console.log(`${folder}/${line}.mp3: ${text}`);
if (flags.includes("--dry")) process.exit(0);

const key = process.env.ASSEMBLYAI_API_KEY;
if (!key) throw new Error("ASSEMBLYAI_API_KEY is not set.");
mkdirSync(folder, { recursive: true });

for (const [line, text] of lines) {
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
  if (!answer.ok) throw new Error(`${line}: ${answer.status}`);
  const sound = Buffer.from(await answer.arrayBuffer());
  // An MP3 file starts with a frame header. Anything else is an error page, so it is not kept.
  if (sound.length < 4000 || sound[0] !== 0xff || (sound[1] & 0xe0) !== 0xe0) {
    throw new Error(
      `${line}: the answer is not an MP3 (${sound.length} bytes). Nothing more was made.`,
    );
  }
  writeFileSync(`${folder}/${line}.mp3`, sound);
  console.log("made", line, sound.length, "bytes");
}
