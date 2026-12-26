// Phone calls. Twilio's ConversationRelay does the listening and the speaking:
// it sends us what she said as text over a WebSocket, and reads aloud whatever
// text we send back. This file runs one such conversation per call.

import { randomBytes } from 'node:crypto';
import twilio from 'twilio';
import { callGreeting } from './persona.js';

const TOKEN_TTL_MS = 2 * 60 * 1000;
const IDLE_MS = 60 * 1000;
// Rough speaking pace, used to wait for speech to finish before hanging up or timing silence.
const PACE = { baseMs: 1500, perCharMs: 70 };

export class VoiceRelay {
  constructor({ config, companion, log = console.log }) {
    this.config = config;
    this.companion = companion;
    this.log = log;
    this.tokens = new Map();
  }

  /** TwiML that connects an answered call to our WebSocket and speaks the first hello. */
  twiml(purpose) {
    const { config } = this;
    const greeting = callGreeting(config, purpose, { first: this.companion.store.state.messages.length === 0 });
    const token = randomBytes(24).toString('hex');
    this.tokens.set(token, { purpose, greeting, expires: Date.now() + TOKEN_TTL_MS });

    const response = new twilio.twiml.VoiceResponse();
    const attributes = {
      url: `${config.publicUrl.replace(/^http/, 'ws')}/relay/${token}`,
      welcomeGreeting: greeting,
      // He speaks in one accent and listens for hers: the two are set separately.
      ttsProvider: config.tts.provider,
      voice: config.tts.voice,
      ttsLanguage: config.tts.language,
      transcriptionLanguage: config.tts.listenLanguage,
      // Names the recogniser would otherwise stumble over.
      hints: [config.mom.name, config.family.name, config.companionName].join(','),
      ...config.tts.extra,
    };
    response.connect().conversationRelay(attributes);
    return response.toString();
  }

  /** TwiML for callers who are not her. */
  rejectTwiml() {
    const response = new twilio.twiml.VoiceResponse();
    response.reject();
    return response.toString();
  }

  /** Each call gets a single-use token, so only a call we set up can open the WebSocket. */
  claim(token) {
    const info = this.tokens.get(token);
    this.tokens.delete(token);
    for (const [t, i] of this.tokens) if (i.expires < Date.now()) this.tokens.delete(t);
    return info && info.expires >= Date.now() ? info : null;
  }

  attach(ws, info) {
    return new CallSession({ ws, info, config: this.config, companion: this.companion, log: this.log });
  }
}

export class CallSession {
  constructor({ ws, info, config, companion, log, idleMs = IDLE_MS, pace = PACE }) {
    this.ws = ws;
    this.info = info;
    this.config = config;
    this.companion = companion;
    this.store = companion.store;
    this.log = log;
    this.idleMs = idleMs;
    this.speakingTime = (text) => pace.baseMs + text.length * pace.perCharMs;

    this.startedAt = Date.now();
    this.heard = []; // what she has said since our last turn
    this.pauseTimer = null;
    this.idleTimer = null;
    this.idleNudges = 0;
    this.turn = null; // the reply being generated: { abort, spoken, cutOffAt }
    this.lastEntry = null; // our most recent logged line, in case she talks over it
    this.closed = false;
    this.ending = false;

    companion.activeCalls++;
    ws.on('message', (data) => this.#onMessage(data));
    ws.on('close', () => this.#onClose());
    ws.on('error', (err) => this.log(`[call] socket error: ${err.message}`));
  }

  #send(message) {
    if (!this.closed && this.ws.readyState === 1) this.ws.send(JSON.stringify(message));
  }

  #say(text) {
    this.#send({ type: 'text', token: text, last: true });
    this.lastEntry = this.store.addMessage({ channel: 'call', role: 'assistant', text });
  }

  #onMessage(data) {
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }
    switch (message.type) {
      case 'setup':
        this.log(`[call] connected (${this.info.purpose}, ${message.callSid ?? 'no sid'})`);
        // Twilio is speaking the greeting right now; record it as our opening line.
        this.lastEntry = this.store.addMessage({ channel: 'call', role: 'assistant', text: this.info.greeting });
        this.#resetIdle(this.speakingTime(this.info.greeting));
        break;
      case 'prompt':
        if (message.last === false) break; // partial transcript, more is coming
        this.#heard(message.voicePrompt ?? '');
        break;
      case 'interrupt':
        this.#interrupted(message.utteranceUntilInterrupt ?? '');
        break;
      case 'error':
        this.log(`[call] relay error: ${message.description ?? JSON.stringify(message)}`);
        break;
      default:
        break; // dtmf and anything new: ignore
    }
  }

  #heard(text) {
    const words = text.trim();
    if (!words || this.ending) return;
    this.heard.push(words);
    this.idleNudges = 0;
    clearTimeout(this.idleTimer);
    // If she carries on before we have said anything, drop the half-made reply and listen.
    if (this.turn && !this.turn.spoken) this.turn.abort.abort();
    // She may pause mid-thought: wait a beat before treating it as her whole turn.
    clearTimeout(this.pauseTimer);
    this.pauseTimer = setTimeout(() => this.#reply(), this.config.voicePauseMs);
  }

  /** She started talking while we were speaking. Keep only what she actually heard. */
  #interrupted(utterance) {
    const heardSoFar = utterance.trim();
    if (this.turn) {
      this.turn.cutOffAt = heardSoFar;
      this.turn.abort.abort();
    } else if (this.lastEntry && heardSoFar && this.lastEntry.text.startsWith(heardSoFar)) {
      this.store.amendMessage(this.lastEntry, heardSoFar);
    }
  }

  async #reply() {
    if (this.closed || this.heard.length === 0) return;
    if (this.turn) {
      // A reply is still winding down after an interruption: come back once it has.
      this.pauseTimer = setTimeout(() => this.#reply(), 50);
      return;
    }
    const said = this.heard.join(' ');
    this.heard = [];
    this.store.addMessage({ channel: 'call', role: 'user', text: said });

    const turn = { abort: new AbortController(), spoken: '', cutOffAt: null };
    this.turn = turn;
    let result;
    try {
      result = await this.companion.brain.respond({
        channel: 'call',
        event: this.#wrapUpHint(),
        signal: turn.abort.signal,
        onText: (delta) => {
          turn.spoken += delta;
          this.#send({ type: 'text', token: delta, last: false });
        },
      });
    } catch (err) {
      this.log(`[error] call reply failed: ${err.message}`);
    }
    this.turn = null;
    if (this.closed) return;

    if (turn.abort.signal.aborted) {
      // Log only the part she heard before talking over it (nothing, if we had not begun).
      const partial = turn.cutOffAt ?? '';
      if (partial) this.lastEntry = this.store.addMessage({ channel: 'call', role: 'assistant', text: partial });
      return;
    }
    if (!result || !result.text) {
      if (turn.spoken) this.#send({ type: 'text', token: '', last: true });
      this.#say(`I'm so sorry, ${this.config.mom.name}, I lost my train of thought for a moment. Would you say that again for me?`);
      this.#resetIdle(this.speakingTime('x'.repeat(90)));
      return;
    }

    this.#send({ type: 'text', token: '', last: true });
    this.lastEntry = this.store.addMessage({ channel: 'call', role: 'assistant', text: result.text });
    if (result.endCall) this.#endAfter(this.speakingTime(result.text));
    else this.#resetIdle(this.speakingTime(result.text));
  }

  /** After a long visit, ask the model to bring things to a gentle close. */
  #wrapUpHint() {
    const minutes = (Date.now() - this.startedAt) / 60_000;
    if (minutes < this.config.maxCallMinutes) return undefined;
    return `You have been on the phone for about ${Math.round(minutes)} minutes. Over your next turn or two, bring the call to a warm close: tell her how much you enjoyed it and that you will talk again soon, then say goodbye and use end_call.`;
  }

  /** If the line goes quiet (she set the phone down), check once, then say goodbye. */
  #resetIdle(afterMs = 0) {
    clearTimeout(this.idleTimer);
    if (this.ending) return;
    this.idleTimer = setTimeout(() => {
      if (this.closed || this.turn || this.heard.length) return;
      const { mom, companionName } = this.config;
      if (this.idleNudges++ === 0) {
        const line = `Are you still there, ${mom.name}? Take all the time you need.`;
        this.#say(line);
        this.#resetIdle(this.speakingTime(line));
      } else {
        const line = `I'll let you go for now, ${mom.name}. It's ${companionName}, and I'll talk with you again soon. God bless you.`;
        this.#say(line);
        this.#endAfter(this.speakingTime(line));
      }
    }, afterMs + this.idleMs);
  }

  #endAfter(ms) {
    this.ending = true;
    clearTimeout(this.idleTimer);
    setTimeout(() => this.#send({ type: 'end' }), ms).unref?.();
  }

  #onClose() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.pauseTimer);
    clearTimeout(this.idleTimer);
    this.turn?.abort.abort();
    // Keep her last words even if she hung up before we could answer them.
    if (this.heard.length) this.store.addMessage({ channel: 'call', role: 'user', text: this.heard.join(' ') });
    this.companion.activeCalls = Math.max(0, this.companion.activeCalls - 1);
    this.log(`[call] ended after ${Math.round((Date.now() - this.startedAt) / 1000)}s`);
  }
}
