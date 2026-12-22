import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { JOBS } from "../jobs";
import { bread } from "../jobs/bread";
import { garden } from "../jobs/garden";
import { listen } from "./ears";

/** Just enough of a browser to open a microphone, with every slow step under the test's control. */
function browser() {
  const track = { stop: vi.fn(), addEventListener: vi.fn() };
  const stream = { getTracks: () => [track] };
  const sent: unknown[] = [];
  let allow: () => void = () => undefined;
  let port: { onmessage?: (event: { data: ArrayBuffer }) => void } = {};
  let socket: FakeSocket | undefined;
  let address = "";

  const opened = (made: FakeSocket, url: string) => {
    socket = made;
    address = url;
  };

  class FakeSocket {
    static OPEN = 1;
    readyState = 0;
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    onclose?: () => void;
    constructor(url: string) {
      opened(this, url);
    }
    send(data: unknown) {
      sent.push(data);
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  }
  class FakeSound {
    state = "running";
    audioWorklet = { addModule: async () => undefined };
    resume = async () => undefined;
    close = async () => undefined;
    createMediaStreamSource = () => ({ connect: () => undefined });
  }
  class FakeWorklet {
    port = (port = {});
  }
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () => new Promise((give) => (allow = () => give(stream))),
    },
  });
  vi.stubGlobal("AudioContext", FakeSound);
  vi.stubGlobal("AudioWorkletNode", FakeWorklet);
  vi.stubGlobal("WebSocket", FakeSocket);
  return {
    track,
    sent,
    allow: () => allow(),
    speak: (n: number) => port.onmessage?.({ data: new Uint8Array([n]).buffer }),
    connect: () => {
      socket!.readyState = 1;
      socket!.onopen?.();
    },
    say: (message: object) => socket!.onmessage?.({ data: JSON.stringify(message) }),
    sayRaw: (data: string) => socket!.onmessage?.({ data }),
    disconnect: () => socket!.close(),
    connected: () => !!socket,
    /** What the socket was opened with. */
    asked: () => new URL(address).searchParams,
  };
}

const ears = () => ({ onOpen: vi.fn(), onWords: vi.fn(), onSentence: vi.fn(), onClose: vi.fn() });

describe("listen", () => {
  let page: ReturnType<typeof browser>;
  beforeEach(() => (page = browser()));
  afterEach(() => vi.unstubAllGlobals());

  test.each([
    { message: { type: "Begin" }, problem: "He can't hear just now. Typing works." },
    { message: { type: "Turn", transcript: "" }, problem: "He can't hear just now. Typing works." },
    { message: { type: "Turn", transcript: "Roots down." }, problem: undefined },
  ])("handles a socket close after $message.type", async ({ message, problem }) => {
    const heard = ears();
    listen(garden, async () => "token", heard);
    page.allow();
    await vi.waitFor(() => expect(page.connected()).toBe(true));
    page.connect();
    page.say(message);
    page.disconnect();
    expect(heard.onClose).toHaveBeenCalledExactlyOnceWith(problem);
  });

  test("skips a broken message without throwing its words", async () => {
    const heard = ears();
    const close = listen(garden, async () => "token", heard);
    page.allow();
    await vi.waitFor(() => expect(page.connected()).toBe(true));
    page.connect();
    expect(() => page.sayRaw('{"type":"Turn","transcript":"plant the marigold')).not.toThrow();
    expect(() => page.sayRaw("null")).not.toThrow();
    page.say({ type: "Turn", transcript: "Roots down.", end_of_turn: true });
    expect(heard.onSentence).toHaveBeenCalledExactlyOnceWith("Roots down.");
    close();
  });

  test("passes on words, then the finished sentence", async () => {
    const heard = ears();
    const close = listen(garden, async () => "token", heard);
    page.allow();
    await vi.waitFor(() => expect(page.connected()).toBe(true));
    expect(heard.onOpen).toHaveBeenCalledOnce();
    page.connect();
    page.say({ type: "Turn", transcript: "Turn it", end_of_turn: false });
    page.say({ type: "Turn", transcript: "Turn it round.", end_of_turn: true });
    expect(heard.onWords).toHaveBeenCalledWith("Turn it");
    expect(heard.onSentence).toHaveBeenCalledWith("Turn it round.");
    close();
    expect(page.track.stop).toHaveBeenCalled();
    expect(heard.onClose).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  test("sends what was said while connecting, in the order it was said", async () => {
    listen(garden, async () => "token", ears());
    page.allow();
    await vi.waitFor(() => expect(page.connected()).toBe(true));
    page.speak(1);
    page.speak(2);
    page.connect();
    page.speak(3);
    const order = page.sent.flatMap((sound) => [...new Uint8Array(sound as ArrayBuffer)]);
    expect(order).toEqual([1, 2, 3]);
  });

  test("stopping while the browser is still asking lets go of the microphone", async () => {
    const heard = ears();
    const getToken = vi.fn(async () => "token");
    listen(garden, getToken, heard)();
    page.allow();
    await vi.waitFor(() => expect(page.track.stop).toHaveBeenCalled());
    expect(heard.onOpen).not.toHaveBeenCalled();
    expect(getToken).not.toHaveBeenCalled();
    expect(page.connected()).toBe(false);
  });

  test("lets go of the microphone when the sound system fails", async () => {
    vi.stubGlobal("AudioContext", function () {
      throw new Error("no sound here");
    });
    const heard = ears();
    listen(garden, async () => "token", heard);
    page.allow();
    await vi.waitFor(() => expect(heard.onClose).toHaveBeenCalled());
    expect(page.track.stop).toHaveBeenCalled();
    expect(heard.onClose.mock.calls[0][0]).toContain("Typing works");
  });

  test("lets go of the microphone when no token comes", async () => {
    const heard = ears();
    listen(garden, async () => Promise.reject(new Error("too many")), heard);
    page.allow();
    await vi.waitFor(() => expect(heard.onClose).toHaveBeenCalled());
    expect(page.track.stop).toHaveBeenCalled();
  });

  test("asks AssemblyAI to cut out the room, for a voice a little way from the screen", async () => {
    listen(bread, async () => "token", ears());
    page.allow();
    await vi.waitFor(() => expect(page.connected()).toBe(true));
    expect(page.asked().get("voice_focus")).toBe("far-field");
    expect(page.asked().get("speech_model")).toBe("universal-3-6-pro");
  });

  test("tells AssemblyAI which job it is listening to", async () => {
    listen(bread, async () => "token", ears());
    page.allow();
    await vi.waitFor(() => expect(page.connected()).toBe(true));
    expect(page.asked().get("prompt")).toBe(
      "Somebody older is telling a beginner what he is doing wrong while he bakes a loaf of bread.",
    );
    const expected = JSON.parse(page.asked().get("keyterms_prompt")!) as string[];
    expect(expected).toContain("flour");
    expect(expected).not.toContain("shovel");
  });

  test.each(JOBS)("$slug: at most 90 words to expect, none of them short", async (job) => {
    listen(job, async () => "token", ears());
    page.allow();
    await vi.waitFor(() => expect(page.connected()).toBe(true));
    const expected = JSON.parse(page.asked().get("keyterms_prompt")!) as string[];
    expect(expected.length).toBeGreaterThan(10);
    expect(expected.length).toBeLessThanOrEqual(90);
    expect(expected.filter((word) => word.length <= 3)).toEqual([]);
    expect(page.asked().get("prompt")).toMatch(new RegExp(` while he ${job.task}\\.$`));
  });

  test("keeps the garden's words to the letter", async () => {
    listen(garden, async () => "token", ears());
    page.allow();
    await vi.waitFor(() => expect(page.connected()).toBe(true));
    expect(page.asked().get("prompt")).toBe(
      "Somebody older is telling a beginner what he is doing wrong while he plants a flower.",
    );
  });
});
