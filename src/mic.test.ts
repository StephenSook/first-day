/// <reference types="node" />
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

type Processor = new () => { process(inputs: Float32Array[][]): boolean };

function record(sampleRate: number, input: Float32Array) {
  const postMessage = vi.fn<(buffer: ArrayBuffer) => void>();
  const registerProcessor = vi.fn<(name: string, processor: Processor) => void>();
  runInNewContext(readFileSync("public/mic.js", "utf8"), {
    sampleRate,
    registerProcessor,
    AudioWorkletProcessor: class {
      port = { postMessage };
    },
  });
  const Mic = registerProcessor.mock.calls[0][1];
  new Mic().process([[input]]);
  expect(postMessage).toHaveBeenCalledOnce();
  return new Int16Array(postMessage.mock.calls[0][0]);
}

test("repeats 400 samples at 8000 Hz to fill one buffer", () => {
  const input = new Float32Array(400);
  input.set([1, -1]);
  const sound = record(8000, input);
  expect(sound).toHaveLength(800);
  expect([...sound.slice(0, 4)]).toEqual([32767, 32767, -32767, -32767]);
});

test("averages 2400 samples at 48000 Hz to fill one buffer", () => {
  const input = new Float32Array(2400);
  input.set([1, 0, 0.5, -1, -1, -1]);
  const sound = record(48000, input);
  expect(sound).toHaveLength(800);
  expect([...sound.slice(0, 2)]).toEqual([16383, -32767]);
});
