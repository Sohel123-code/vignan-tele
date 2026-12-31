const FRAME = 320;            // 20 ms of 8 kHz 16-bit audio; Exotel needs whole frames
const CHUNK = 1600;           // 100 ms, Exotel's recommended message size
const LEAD_MS = 800;          // how far ahead of playback to send
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Plays sentences in order at real-time pace, and can be cut off instantly. */
export class Speaker {
  /** speak(text, language, signal) => async iterable of PCM buffers */
  constructor({ speak, sendAudio, sendClear, onSentence, onIdle, onError }) {
    Object.assign(this, { speak, sendAudio, sendClear, onSentence, onIdle, onError });
    this.queue = [];
    this.playUntil = 0;
    this.running = false;
    this.open = false;
    this.epoch = 0;
    this.abort = new AbortController();
  }

  /** Milliseconds of speech still to be heard, or Infinity while more is being written. */
  get remaining() {
    const items = [this.current, ...this.queue].filter(Boolean);
    if (this.open || items.some((i) => !i.audio.done)) return Infinity;
    const unsent = items.reduce((n, i) => n + (i.rest?.length ?? 0) + i.audio.chunks.reduce((m, c) => m + c.length, 0), 0);
    return Math.max(0, this.playUntil - Date.now()) + unsent / 16;
  }

  get speaking() { return this.running || Date.now() < this.playUntil; }

  /** Starts fetching audio immediately so consecutive sentences run together. */
  say(text, language, ready) {
    const audio = this.#collect(ready ? [ready] : this.speak(text, language, this.abort.signal));
    this.queue.push({ text, language, audio });
    this.open = true;
    if (!this.running) this.#run(this.epoch);
  }

  /** No more sentences in this turn; onIdle fires once playback ends. */
  finish() {
    this.open = false;
    if (!this.running) this.#run(this.epoch);
  }

  stop() {
    this.epoch++;
    this.abort.abort();
    this.abort = new AbortController();
    this.queue = [];
    this.current = null;
    this.playUntil = 0;
    this.running = false;
    this.open = false;
    this.sendClear();
  }

  #collect(source) {
    const audio = { chunks: [], done: false, error: null, wake: () => {} };
    (async () => {
      try { for await (const c of source) { audio.chunks.push(c); audio.wake(); } }
      catch (e) { audio.error = e; }
      audio.done = true;
      audio.wake();
    })();
    return audio;
  }

  async #run(epoch) {
    this.running = true;
    const live = () => epoch === this.epoch;
    while (live() && this.queue.length) {
      const item = this.current = this.queue.shift();
      let rest = Buffer.alloc(0), started = false;
      for (;;) {
        if (item.audio.chunks.length) {
          rest = Buffer.concat([rest, ...item.audio.chunks.splice(0)]);
        } else if (!item.audio.done) {
          await new Promise((r) => { item.audio.wake = r; });
          if (!live()) return;
          continue;
        }
        const last = item.audio.done && !item.audio.chunks.length;
        if (last && rest.length % FRAME) rest = Buffer.concat([rest, Buffer.alloc(FRAME - (rest.length % FRAME))]);
        while (rest.length >= CHUNK || (last && rest.length)) {
          const wait = this.playUntil - Date.now() - LEAD_MS;
          if (wait > 0) await sleep(wait);
          if (!live()) return;
          if (!started) { started = true; this.onSentence(item); }
          const chunk = rest.subarray(0, CHUNK);
          item.rest = rest = rest.subarray(chunk.length);
          this.sendAudio(chunk);
          this.playUntil = Math.max(this.playUntil, Date.now()) + chunk.length / 16;
        }
        if (last) break;
      }
      if (item.audio.error && live()) this.onError(item.audio.error);
    }
    if (!live()) return;
    this.current = null;
    this.running = false;
    if (this.open) return; // the model is still writing; say() restarts us
    const wait = this.playUntil - Date.now();
    if (wait > 0) await sleep(wait);
    if (live() && !this.running && !this.open) this.onIdle();
  }
}
