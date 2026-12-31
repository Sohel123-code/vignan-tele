import { Speaker } from './speaker.js';
import { ReplyParser } from './reply-parser.js';
import { buildSystemPrompt, LINES, timeNote } from './prompt.js';

const REPLY_IN = {
  'te-IN': 'Reply in Telugu, in Telugu script, starting with [te].',
  'hi-IN': 'Reply in Hindi, in Devanagari script, starting with [hi].',
  'en-IN': 'Reply in English, starting with [en].',
};
// Only these. In tests, adding names or exams made recognition hear them in place of short answers.
const KEYTERMS = ['Telugu', 'Hindi', 'English'];
const SILENCE_MS = 8000;
const MAX_CALL_MS = 300_000;

// Listening noises: heard while the AI talks, they should not stop it.
const BACKCHANNEL = /^(h+m+|m+|mhm|uh ?huh|ok(ay)?|yes|yeah|ya|ha+n*|ji|haan ji|accha|avunu|sare|హా+|ఆ+|ఊ+|హ్మ్+|అవును|సరే|ఓకే|हाँ|हां|हा|जी|हम्म*|अच्छा|ठीक है|ओके)$/iu;
const HELLO = /^((hello|hallo|హలో|हैलो|हेलो)\s*)+$/iu;
const HOLD_ON = /^(wait|stop|one (minute|second|sec)|hold on|excuse me|ఒక్క నిమిషం|ఒక నిమిషం|ఆగండి|एक मिनट|रुकिए|सुनिए)/iu;
const FILLER = /^(and|the|a|an|so|uh+|um+|er+|ah+|oh|but|to|of|in|is|it|\p{L})$/iu;
const clean = (t) => t.replace(/[.,!?।'"-]+/g, ' ').replace(/\s+/g, ' ').trim();
const words = (t) => clean(t).split(' ').filter(Boolean);
export const isBackchannel = (t) => BACKCHANNEL.test(clean(t)) || (words(t).length > 1 && words(t).every((w) => BACKCHANNEL.test(w)));
export const isHello = (t) => HELLO.test(clean(t));
/** Scraps that recognition produces from line noise. */
export const isNoise = (t) => words(t).every((w) => FILLER.test(w));

/** True when the phone has simply picked up the AI's own voice. */
export function isEcho(text, spoken) {
  const heard = words(text.toLowerCase()), said = new Set(words(spoken.toLowerCase()));
  if (!heard.length) return false;
  // "English" straight after "Telugu, Hindi, or English?" is an answer.
  if (heard.length <= 2 && requestedLanguage(text) && NAMES.filter(([, re]) => re.test(spoken)).length > 1) return false;
  return heard.filter((w) => said.has(w)).length / heard.length >= 0.7;
}

const NAMES = [
  ['te-IN', /telugu|తెలుగు|तेलुगु|तेलुगू/i], ['hi-IN', /hindi|హిందీ|హింది|हिंदी|हिन्दी/i],
  ['en-IN', /english|ఇంగ్లీష్|ఇంగ్లిష్|इंग्लिश|अंग्रेज़ी|अंग्रेजी/i],
];
const NEGATIVE = /\b(not|no|don'?t|can'?t)\b|రాదు|వద్దు|కాదు|नहीं|मत/i;

/**
 * The language the person has asked for, or has plainly moved to. Null when it is
 * unclear, which leaves the choice to the model.
 */
export function requestedLanguage(text, detected) {
  const named = NAMES.filter(([, re]) => re.test(text));
  if (named.length) return named.length === 1 && !NEGATIVE.test(text) ? named[0][0] : null;
  // English words are common in Telugu and Hindi speech, so only those two count as a move.
  return words(text).length >= 3 && ['te-IN', 'hi-IN'].includes(detected) ? detected : null;
}

/** Removes runs of the AI's own words from what was heard, leaving the person's reply. */
export function withoutEcho(text, spoken) {
  const heard = words(text), said = ` ${clean(spoken).toLowerCase()} `, kept = [];
  let echoed = false;
  for (let i = 0; i < heard.length;) {
    let n = heard.length - i;
    while (n >= 3 && !said.includes(` ${heard.slice(i, i + n).join(' ').toLowerCase()} `)) n--;
    if (n >= 3) { i += n; echoed = true; } else kept.push(heard[i++]);
  }
  return echoed ? kept.join(' ') : text;
}

/** One phone call: Exotel audio in and out, speech recognition, the model, and speech. */
export class CallSession {
  constructor({ ws, streamSid, call, lead, settings, greeting, greetingAudio, sarvam, onMessage, onEnd, log = console }) {
    Object.assign(this, { ws, streamSid, call, lead, settings, sarvam, onMessage, onEnd, log });
    this.system = buildSystemPrompt(settings, lead, call);
    this.messages = [];
    this.language = 'en-IN';
    this.wanted = 'en-IN'; // until they choose
    this.startedAt = Date.now();
    this.silences = 0;
    this.failures = 0;
    this.inbound = [];

    this.speaker = new Speaker({
      speak: (text, language, signal) => sarvam.speak(text, language, settings.voice, signal),
      sendAudio: (pcm) => this.#send({ event: 'media', media: { payload: pcm.toString('base64') } }),
      sendClear: () => this.#send({ event: 'clear' }),
      onSentence: (s) => this.#spoken(s),
      onIdle: () => this.#onIdle(),
      onError: (e) => this.#onSpeechError(e),
    });
    this.stt = sarvam.transcribe({
      language: 'auto',
      keyterms: KEYTERMS,
      onEvent: (e) => this.#onSpeech(e),
      onDown: () => this.#giveUp('Speech recognition was unavailable'),
    });

    this.speaker.say(greeting, 'en-IN', greetingAudio);
    this.speaker.finish();
    this.maxTimer = setTimeout(() => this.end('Maximum call length reached'), MAX_CALL_MS);
  }

  /** 8 kHz PCM from the caller. Batched to 100 ms to keep message overhead low. */
  audio(pcm) {
    this.inbound.push(pcm);
    if (this.inbound.length >= 5) this.stt.audio(Buffer.concat(this.inbound.splice(0)));
  }

  end(reason) {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.maxTimer);
    clearTimeout(this.timer);
    this.abort?.abort();
    this.speaker.stop();
    this.stt.close();
    this.ws.close();
    this.onEnd({ messages: this.messages, language: this.language, reason, error: this.error ?? null });
  }

  #send(msg) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ ...msg, stream_sid: this.streamSid }));
  }

  #record(m) { this.onMessage(m); }

  #spoken({ text, language }) {
    let m = this.messages.at(-1);
    if (m?.role === 'assistant' && m.turn === this.turn) m.text += ' ' + text;
    else {
      m = { seq: this.messages.length, role: 'assistant', text, language, interrupted: false, turn: this.turn };
      this.messages.push(m);
    }
    this.#record(m);
  }

  // ---- listening ----
  // The AI asks one thing, stops, and waits. While it is talking, only clear speech
  // (three words, or "wait") stops it; shorter answers are kept until it has finished.

  #onSpeech(e) {
    if (this.ended) return;
    if (e.event === 'vad.speech_start') {
      this.began = { talking: this.speaker.speaking, left: this.speaker.remaining };
      this.hearing = true;
      // They carried on before we answered: let them finish.
      if (this.thinking && !this.speaker.speaking) { this.abort?.abort(); this.thinking = false; this.owed = true; }
      clearTimeout(this.timer);
      return;
    }
    if (e.event === 'vad.speech_end') { this.hearing = false; return this.#wait(); }
    if (e.event === 'error') return this.log.warn(`[admission] speech recognition: ${e.code} ${e.message}`);
    if (e.event === 'transcript.partial') { if (this.speaker.speaking && this.#isInterruption(e.text)) this.#interrupt(); return; }
    if (e.event === 'transcript.final') {
      this.hearing = false;
      this.#onUtterance(e);
    }
  }

  #lastSaid() { return this.messages.findLast((m) => m.role === 'assistant')?.text ?? ''; }

  #isInterruption(text) {
    const t = clean(withoutEcho(text, this.#lastSaid()));
    if (isNoise(t) || isBackchannel(t) || isHello(t) || isEcho(t, this.#lastSaid())) return false;
    return HOLD_ON.test(t) || words(t).length >= 3;
  }

  #interrupt() {
    this.speaker.stop();
    this.abort?.abort();
    this.thinking = false;
    this.closing = false;
    const m = this.messages.findLast((x) => x.role === 'assistant');
    if (m && m.turn === this.turn) { m.interrupted = true; this.#record(m); }
    clearTimeout(this.timer);
  }

  #onUtterance({ text, language }) {
    // Recognition detects the language of every utterance, so people can switch freely.
    // If it lands on one we do not offer, pin it to the language of the conversation.
    if (language && !(language in LINES)) this.stt.setLanguage(this.language);
    const { talking = false, left = 0 } = this.began ?? {};
    this.began = null;
    const said = this.#lastSaid();
    text = withoutEcho(text, said);
    if (isNoise(text) || ((talking || words(text).length >= 4) && isEcho(text, said))) return this.#wait();

    // Cutting in stops the AI; if a partial already did, `talking` is still true but it is quiet now.
    if (this.speaker.speaking && this.#isInterruption(text) && !(this.closing && words(text).length < 3)) this.#interrupt();
    const m = { seq: this.messages.length, role: 'user', text, language: language ?? this.language, interrupted: false };
    this.messages.push(m);
    this.#record(m);
    this.silences = 0;
    this.wanted = requestedLanguage(text, language) ?? this.wanted;
    if (this.closing) return; // "thank you", "bye"
    // "Okay" or "yes" in the middle of our sentence only means they are listening.
    const listening = talking && left > 1500 && (isBackchannel(text) || isHello(text));
    if (!listening) this.owed = true;
    if (this.owed && !this.speaker.speaking) this.#respond();
    else this.#wait();
  }

  /** Nothing to say right now: wait for the person, for as long as makes sense. */
  #wait() {
    if (this.ended || this.closing || this.hearing || this.speaker.speaking || this.thinking) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.owed) return this.#respond();
      this.turn = (this.turn ?? 0) + 1;
      if (++this.silences >= 3) return this.#sayAndClose(LINES[this.language].noReply);
      // First check they are there, then repeat the question itself.
      const again = this.silences === 2 && this.question;
      this.speaker.say(again ? again.text : LINES[this.language].stillThere, again ? again.language : this.language);
      this.speaker.finish();
    }, this.owed ? 1800 : SILENCE_MS);
  }

  // ---- thinking and talking ----

  #history() {
    const out = [{ role: 'system', content: this.system }, { role: 'user', content: '(The call is answered.)' }];
    for (const m of this.messages) {
      const text = m.interrupted ? `${m.text} (interrupted)` : m.text;
      if (out.at(-1).role === m.role) out.at(-1).content += ' ' + text;
      else out.push({ role: m.role, content: text });
    }
    // The model follows an instruction beside the question more reliably than one in its prompt.
    if (this.wanted && out.at(-1).role === 'user') out.at(-1).content += `\n(${REPLY_IN[this.wanted]})`;
    const note = timeNote((Date.now() - this.startedAt) / 1000);
    if (note) out[0].content += `\n\n# Right now\n${note}`;
    return out;
  }

  async #respond() {
    clearTimeout(this.timer);
    this.abort?.abort(); // they kept talking: answer everything together
    const abort = this.abort = new AbortController();
    this.owed = false;
    this.turn = (this.turn ?? 0) + 1;
    this.thinking = true;
    const parser = new ReplyParser(this.wanted ?? this.language);
    let said = 0, last = '';
    const handle = (events) => {
      for (const e of events) {
        // Never hang up straight after asking something.
        if (e.type === 'end') this.closing = !last.endsWith('?');
        else {
          last = e.text;
          if (last.endsWith('?')) this.question = e;
          this.language = e.language;
          this.speaker.say(e.text, e.language);
          said++;
        }
      }
    };
    try {
      for await (const text of this.sarvam.chat(this.#history(), abort.signal)) {
        if (abort.signal.aborted) return;
        handle(parser.push(text));
      }
      if (abort.signal.aborted) return;
      handle(parser.flush());
      if (!said && !this.closing) throw new Error('The model returned an empty reply');
      this.failures = 0;
    } catch (e) {
      if (abort.signal.aborted || this.ended) return;
      this.log.error('[admission] reply failed:', e.message);
      if (++this.failures >= 2) return this.#giveUp('The AI model was unavailable');
      if (!said) this.speaker.say(LINES[this.language].repeat, this.language);
    }
    this.thinking = false;
    this.speaker.finish();
  }

  #onSpeechError(e) {
    this.log.error('[admission] speech failed:', e.message);
    if (++this.failures >= 2) this.#giveUp('Speech output was unavailable');
  }

  #giveUp(error) {
    if (this.ended || this.error) return;
    this.error = error;
    this.abort?.abort();
    this.speaker.stop();
    this.#sayAndClose(LINES[this.language].trouble);
    // If speech itself is down nothing will play, so do not wait forever.
    setTimeout(() => this.end(error), 12_000).unref();
  }

  #sayAndClose(line) {
    this.closing = true;
    this.turn = (this.turn ?? 0) + 1;
    this.speaker.say(line, this.language);
    this.speaker.finish();
  }

  #onIdle() {
    if (this.ended) return;
    this.thinking = false;
    if (this.closing) {
      // Let the last words cross the phone network before hanging up.
      this.timer = setTimeout(() => this.closing && this.end('Conversation finished'), 1200);
    } else this.#wait();
  }
}

export const languageName = (code) => ({ 'te-IN': 'Telugu', 'hi-IN': 'Hindi', 'en-IN': 'English' })[code] ?? null;
