// Runs beside the page. Hands over the microphone as 16-bit sound at 16,000 samples a second,
// fifty milliseconds at a time, whatever speed the microphone itself runs at.
const RATE = 16000;

class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sound = new Int16Array(RATE / 20);
    this.at = 0;
    this.sum = 0;
    this.count = 0;
    this.due = 0;
  }
  process([input]) {
    const heard = input[0];
    if (!heard) return true;
    for (const value of heard) {
      this.sum += value;
      this.count++;
      this.due += RATE / sampleRate;
      if (this.due < 1) continue;
      const level = Math.max(-1, Math.min(1, this.sum / this.count));
      this.sum = 0;
      this.count = 0;
      while (this.due >= 1) {
        this.due -= 1;
        this.sound[this.at++] = level * 32767;
        if (this.at === this.sound.length) {
          this.port.postMessage(this.sound.slice().buffer);
          this.at = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("mic", Mic);
