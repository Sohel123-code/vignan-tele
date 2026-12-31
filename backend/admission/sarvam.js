import WebSocket from 'ws';

const API = 'https://api.sarvam.ai';
// Both hosted by Sarvam. The first keeps to one question per turn far better; the second is the backup.
const CHAT_MODELS = ['deepseekv4.1-flash-1017-interactive', 'sarvam-105b-conversations'];
// Problems with one key or one server, where trying the next key can help.
const RETRYABLE = new Set([401, 402, 403, 408, 429, 500, 502, 503, 504]);

export class SarvamError extends Error {
  constructor(status, message) { super(`Sarvam ${status}: ${message}`); this.status = status; }
}

export function createSarvam(keys) {
  // Keys that are out of credit or rejected are skipped for a while, by speech, chat and listening alike.
  const resting = new Map();
  const REST_MS = 10 * 60_000;
  let turn = 0;
  const pick = (avoid) => {
    const now = Date.now();
    const ready = keys.filter((k) => !(resting.get(k) > now));
    const pool = ready.length ? ready : keys;
    return pool.find((k, i) => i >= turn % pool.length && k !== avoid) ?? pool.find((k) => k !== avoid) ?? pool[0];
  };
  const failed = (key, status) => {
    if ([401, 402, 403].includes(status)) resting.set(key, Date.now() + REST_MS);
    else turn++;
  };

  async function post(path, body, { signal, timeout = 15_000 } = {}) {
    let last, key;
    for (let i = 0; i <= keys.length; i++) {
      key = pick(last && key);
      try {
        const res = await fetch(API + path, {
          method: 'POST',
          headers: { 'api-subscription-key': key, 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]),
        });
        if (res.ok) return res;
        last = new SarvamError(res.status, (await res.text()).slice(0, 300));
      } catch (e) {
        if (signal?.aborted) throw e;
        last = e;
      }
      if (last.status && !RETRYABLE.has(last.status)) throw last;
      failed(key, last.status);
      // An empty key costs only a moment; a struggling service is not worth many retries on a live call.
      if (![401, 402, 403].includes(last.status) && i >= 2) break;
    }
    throw last;
  }

  return {
    /** Streams 8 kHz 16-bit mono PCM. */
    async *speak(text, language, voice, signal) {
      const res = await post('/text-to-speech/stream', {
        text, language_code: language, model: 'bulbul:v3', speaker: voice,
        speech_sample_rate: 8000, output_audio_codec: 'linear16', enable_preprocessing: true,
      }, { signal });
      for await (const chunk of res.body) yield Buffer.from(chunk);
    },

    /** Streams reply text, falling back to a second model if the first is unavailable. */
    async *chat(messages, signal) {
      let res;
      for (const model of CHAT_MODELS) {
        try {
          res = await post('/v2/chat/completions', {
            model, messages, stream: true, max_tokens: 400, temperature: 0.4,
            ...(model.startsWith('deepseek') && { reasoning_effort: 'none' }),
          }, { signal, timeout: 12_000 });
          break;
        } catch (e) {
          if (signal?.aborted || model === CHAT_MODELS.at(-1)) throw e;
        }
      }
      const decoder = new TextDecoder();
      let buf = '';
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
          const text = JSON.parse(line.slice(5)).choices?.[0]?.delta?.content;
          if (text) yield text;
        }
      }
    },

    /** One JSON object matching `schema`. */
    async extract(messages, schema) {
      let last;
      // Hosted by Sarvam. sarvam-105b often pads structured output with endless blank lines, so it is not used here.
      for (const [model, reasoning_effort] of [['deepseekv4.1-flash-1214', 'none'], ['deepseekv4.1-flash-1214', 'none'], ['qwen38-27b', 'none']]) {
        try {
          const res = await post('/v2/chat/completions', {
            model, messages, max_tokens: 1500, temperature: last ? 0.3 : 0, reasoning_effort,
            response_format: { type: 'json_schema', json_schema: { name: 'call_record', strict: true, schema } },
          }, { timeout: 45_000 });
          const record = JSON.parse((await res.json()).choices[0].message.content);
          const missing = schema.required.filter((k) => !(k in record));
          if (missing.length || !record.summary?.trim()) throw new Error(`Incomplete record: ${missing.join(', ') || 'no summary'}`);
          return record;
        } catch (e) { last = e; }
      }
      throw last;
    },

    /** Live transcription. Reconnects by itself; calls onDown if it cannot. */
    transcribe({ language, keyterms, onEvent, onDown }) {
      let ws, closed = false, attempts = 0, held = [];
      const open = () => {
        const q = new URLSearchParams({
          language_code: language, model: 'saaras:v4', mode: 'codemix', stream_type: 'fast',
          encoding: 'linear16', sample_rate: '8000', silence_duration_ms: '800', threshold: '0.6',
          keyterms: JSON.stringify(keyterms.map((k) => k.slice(0, 64)).slice(0, 50)),
        });
        const key = pick();
        ws = new WebSocket(`wss://api.sarvam.ai/speech-to-text-realtime/ws?${q}`, {
          headers: { 'api-subscription-key': key }, handshakeTimeout: 6000,
        });
        ws.on('message', (d) => {
          const m = JSON.parse(d);
          if (m.event === 'error' && m.is_fatal) failed(key, m.status_code);
          if (m.event === 'session.begin') {
            attempts = 0;
            for (const a of held) sendAudio(a);
            held = [];
          }
          onEvent(m);
        });
        ws.on('error', () => {}); // always followed by 'close'
        ws.on('close', () => {
          if (closed) return;
          if (++attempts > keys.length + 2) { closed = true; return onDown(); }
          setTimeout(() => !closed && open(), Math.min(100 * attempts, 500));
        });
      };
      const sendAudio = (pcm) => ws.send(JSON.stringify({ event: 'audio_input', audio: pcm.toString('base64') }));
      open();
      return {
        audio(pcm) {
          if (ws.readyState === WebSocket.OPEN) sendAudio(pcm);
          else if (held.push(pcm) > 50) held.shift(); // keep the last ~5 s while reconnecting
        },
        setLanguage(l) {
          language = l;
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event: 'config.update', language_code: l }));
        },
        close() { closed = true; ws.close(); },
      };
    },
  };
}
