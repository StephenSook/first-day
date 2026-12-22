import type { Job } from "../jobs/types";

const LISTEN_URL = "wss://streaming.assemblyai.com/v3/ws";
/** The microphone closes itself after this long without anybody speaking. */
const QUIET = 2 * 60 * 1000;
/** How long the browser gets to start its sound system. */
const START = 3000;
/** Pieces of kept sound in one message. AssemblyAI takes at most a second at a time. */
const PIECES = 20;

const CANT_HEAR = "He can't hear just now. Typing works.";
const BLOCKED = "The browser is blocking the microphone. Typing works.";

type Heard = {
  /** The microphone is on. Everything said from now on is kept. */
  onOpen: () => void;
  /** The sentence so far, while it is still being said. */
  onWords: (words: string) => void;
  /** A finished sentence. */
  onSentence: (words: string) => void;
  /** The microphone is off. A message means nobody asked for that. */
  onClose: (problem?: string) => void;
};

/** What AssemblyAI should expect to hear in this job, so "root" does not come back as "route". */
export const hintFor = (job: Job) => ({
  keyterms: JSON.stringify(
    [...new Set(job.steps.flatMap((step) => step.about.filter((word) => word.length > 3)))].slice(
      0,
      90,
    ),
  ),
  prompt: `Somebody older is telling a beginner what he is doing wrong while he ${job.task}.`,
});

function joined(pieces: ArrayBuffer[]) {
  const all = new Uint8Array(pieces.reduce((size, piece) => size + piece.byteLength, 0));
  let at = 0;
  for (const piece of pieces) {
    all.set(new Uint8Array(piece), at);
    at += piece.byteLength;
  }
  return all;
}

/**
 * Opens the microphone and streams it to AssemblyAI. Sound is kept while the connection opens, so
 * nothing said in that second is lost. The function it returns works at once, even while the
 * browser is still asking for permission.
 */
export function listen(job: Job, getToken: () => Promise<string>, heard: Heard): () => void {
  const hint = hintFor(job);
  let open = true;
  let worked = false;
  let quiet = 0;
  let mic: MediaStream | undefined;
  let audio: AudioContext | undefined;
  let socket: WebSocket | undefined;
  let waiting: ArrayBuffer[] = [];

  const close = (problem?: string) => {
    if (!open) return;
    open = false;
    waiting = [];
    clearTimeout(quiet);
    for (const track of mic?.getTracks() ?? []) track.stop();
    void audio?.close();
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "Terminate" }));
    socket?.close();
    heard.onClose(problem);
  };
  const waitForSpeech = () => {
    clearTimeout(quiet);
    quiet = window.setTimeout(() => close(), QUIET);
  };

  const begin = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    mic = stream;
    // Stopped while the browser was asking.
    if (!open) return stream.getTracks().forEach((track) => track.stop());
    stream.getTracks().forEach((track) => track.addEventListener("ended", () => close()));

    const sound = new AudioContext();
    audio = sound;
    await sound.audioWorklet.addModule("/mic.js");
    await Promise.race([sound.resume(), new Promise((late) => setTimeout(late, START))]);
    if (!open) return;
    if (sound.state !== "running") throw new Error("The sound system did not start.");
    const worklet = new AudioWorkletNode(sound, "mic");
    worklet.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
      if (!open) return;
      if (socket?.readyState === WebSocket.OPEN) socket.send(data);
      else waiting.push(data);
    };
    sound.createMediaStreamSource(stream).connect(worklet);
    waitForSpeech();
    heard.onOpen();

    const query = new URLSearchParams({
      token: await getToken(),
      speech_model: "universal-3-6-pro",
      sample_rate: "16000",
      encoding: "pcm_s16le",
      language_codes: '["en"]',
      // Longer than usual, because people stop to think in the middle of a sentence.
      min_turn_silence: "700",
      max_turn_silence: "2400",
      // A family sits back from the screen, often with a television or other people talking, so
      // AssemblyAI cuts out the room and keeps the main voice before it reads the words.
      voice_focus: "far-field",
      keyterms_prompt: hint.keyterms,
      prompt: hint.prompt,
    });
    if (!open) return;
    const line = new WebSocket(`${LISTEN_URL}?${query}`);
    socket = line;
    line.onopen = () => {
      // Sent before this function ends, so new sound can't get in front of the kept sound.
      while (waiting.length) line.send(joined(waiting.splice(0, PIECES)));
    };
    line.onmessage = ({ data }: MessageEvent<string>) => {
      let said: { type?: string; transcript?: string; end_of_turn?: boolean } | null;
      try {
        said = JSON.parse(data);
      } catch {
        // A broken message is skipped. Thrown, its text (someone's words) would be in the error.
        return;
      }
      if (said?.type !== "Turn" || !said.transcript || !open) return;
      // Words have come back, so from now on a close is only the ten-minute limit.
      worked = true;
      waitForSpeech();
      if (said.end_of_turn) heard.onSentence(said.transcript);
      else heard.onWords(said.transcript);
    };
    // Once it has worked, a close is only the ten-minute limit.
    line.onclose = () => close(worked ? undefined : CANT_HEAR);
  };

  begin().catch((error: unknown) => {
    const refused = error instanceof DOMException && error.name === "NotAllowedError";
    close(refused ? BLOCKED : CANT_HEAR);
  });
  return () => close();
}
