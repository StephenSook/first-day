// Runs beside the page. Hands over the microphone as 16-bit sound, fifty milliseconds at a time.
class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sound = new Int16Array(Math.round(sampleRate / 20));
    this.at = 0;
  }
  process([input]) {
    const heard = input[0];
    if (!heard) return true;
    for (const value of heard) {
      this.sound[this.at++] = Math.max(-1, Math.min(1, value)) * 32767;
      if (this.at === this.sound.length) {
        this.port.postMessage(this.sound.slice().buffer);
        this.at = 0;
      }
    }
    return true;
  }
}
registerProcessor("mic", Mic);
