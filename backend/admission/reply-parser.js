import { LANGUAGES } from './prompt.js';

// The script is a surer sign of the language than the model's own tag.
const languageOf = (text, tagged) => {
  const count = (re) => (text.match(re) ?? []).length;
  const te = count(/\p{Script=Telugu}/gu), hi = count(/\p{Script=Devanagari}/gu);
  if (te || hi) return te >= hi ? 'te-IN' : 'hi-IN';
  return tagged;
};

/**
 * Turns streamed model text into speakable sentences as early as possible.
 * Emits { type: 'sentence', text, language } and { type: 'end' }.
 */
export class ReplyParser {
  constructor(language) { this.language = language; this.buf = ''; }

  push(text) { this.buf += text; return this.#drain(false); }
  flush() { return this.#drain(true); }

  #drain(final) {
    const out = [];
    const sentence = (raw) => {
      const text = raw.replace(/[*_#`]+/g, '').replace(/\s+/g, ' ').trim();
      if (/[\p{L}\p{N}]/u.test(text)) out.push({ type: 'sentence', text, language: languageOf(text, this.language) });
    };
    for (;;) {
      const tag = this.buf.match(/\[([^\[\]]{1,20})\]/);
      const head = tag ? this.buf.slice(0, tag.index) : this.buf;
      // Sentence end needs following whitespace, so "92.5" and "B.Tech" stay whole.
      const stop = head.match(/^\s*.{12,}?[.?!।](?=\s)/su);
      if (stop) {
        sentence(stop[0]);
        this.buf = this.buf.slice(stop[0].length);
      } else if (tag) {
        sentence(head);
        this.buf = this.buf.slice(tag.index + tag[0].length);
        const name = tag[1].trim().toLowerCase();
        if (LANGUAGES[name]) this.language = LANGUAGES[name];
        else if (name === 'end') out.push({ type: 'end' });
      } else break;
    }
    if (final) { sentence(this.buf.replace(/\[[^\]]*$/, '')); this.buf = ''; }
    return out;
  }
}
