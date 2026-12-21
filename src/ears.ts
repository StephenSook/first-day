import { garden } from "../convex/jobs/garden";

const LISTEN_URL = "wss://streaming.assemblyai.com/v3/ws";
/** The microphone closes itself after this long without anybody speaking. */
const QUIET = 2 * 60 * 1000;
/** Plenty for speech, and a third of the sound to send. */
const RATE = 16_000;
/** AssemblyAI takes at most a second of sound in one message. */
const SECOND = RATE * 2;

type Heard = {
  /** The sentence so far, while it is still being said. */
  onWords: (words: string) => void;
  /** A finished sentence. */
  onSentence: (words: string) => void;
  /** The microphone closed. A message means it was not asked to. */
  onClose: (problem?: string) => void;
};

/** What AssemblyAI should expect to hear, so "root" does not come back as "route". */
const EXPECT = JSON.stringify(
  [...new Set(garden.steps.flatMap((step) => step.about.filter((word) => word.length > 3)))].slice(
    0,
    90,
  ),
);

/**
 * Opens the microphone and streams it to AssemblyAI. Sound is kept from the first instant, so
 * nothing said while the connection opens is lost. Returns a function that closes it.
 */
export async function listen(getToken: () => Promise<string>, heard: Heard): Promise<() => void> {
  const mic = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const audio = new AudioContext({ sampleRate: RATE });
  let socket: WebSocket | undefined;
  let waiting: ArrayBuffer[] = [];
  let open = true;
  let quiet = 0;
  const wait = () => {
    clearTimeout(quiet);
    quiet = window.setTimeout(() => close(), QUIET);
  };

  const close = (problem?: string) => {
    if (!open) return;
    open = false;
    waiting = [];
    clearTimeout(quiet);
    for (const track of mic.getTracks()) track.stop();
    void audio.close();
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "Terminate" }));
    socket?.close();
    heard.onClose(problem);
  };

  try {
    await audio.audioWorklet.addModule("/mic.js");
    const worklet = new AudioWorkletNode(audio, "mic");
    worklet.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(data);
      else if (open) waiting.push(data);
    };
    audio.createMediaStreamSource(mic).connect(worklet);

    const query = new URLSearchParams({
      token: await getToken(),
      speech_model: "universal-3-6-pro",
      sample_rate: String(RATE),
      encoding: "pcm_s16le",
      language_codes: '["en"]',
      // Longer than usual, because people stop to think in the middle of a sentence.
      min_turn_silence: "700",
      max_turn_silence: "2400",
      keyterms_prompt: EXPECT,
      prompt:
        "Somebody older is telling a beginner what he is doing wrong while he plants a flower.",
    });
    if (!open) return close;
    socket = new WebSocket(`${LISTEN_URL}?${query}`);
    socket.onopen = () => {
      void new Blob(waiting).arrayBuffer().then((kept) => {
        for (let at = 0; at < kept.byteLength; at += SECOND) {
          const part = kept.slice(at, at + SECOND);
          if (part.byteLength >= SECOND / 20) socket?.send(part);
        }
      });
      waiting = [];
      wait();
    };
    socket.onmessage = ({ data }: MessageEvent<string>) => {
      const said = JSON.parse(data) as { type: string; transcript?: string; end_of_turn?: boolean };
      if (said.type !== "Turn" || !said.transcript || !open) return;
      wait();
      if (said.end_of_turn) heard.onSentence(said.transcript);
      else heard.onWords(said.transcript);
    };
    let heardOnce = false;
    socket.addEventListener("message", () => (heardOnce = true));
    // Once it has worked, a close is only the ten-minute limit. Talk again and it reopens.
    socket.onclose = () => close(heardOnce ? undefined : "He can't hear just now. Typing works.");
  } catch (error) {
    close();
    throw error;
  }
  return close;
}
