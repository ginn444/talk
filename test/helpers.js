import { loadConfig } from '../src/config.js';
import { Store } from '../src/store.js';
import { Companion } from '../src/companion.js';
import { Brain } from '../src/brain.js';

export const AUTH_TOKEN = 'test-auth-token';

export function testConfig(overrides = {}) {
  return loadConfig({
    MOM_NAME: 'Ruth',
    MOM_PHONE: '(555) 010-0001',
    FAMILY_NAME: 'Sam',
    FAMILY_RELATION: 'daughter',
    FAMILY_PHONE: '+15550100002',
    TWILIO_ACCOUNT_SID: 'ACtest',
    TWILIO_AUTH_TOKEN: AUTH_TOKEN,
    TWILIO_PHONE_NUMBER: '+15550100003',
    PUBLIC_URL: 'https://companion.example',
    TIMEZONE: 'America/Chicago',
    TEXTING: 'on',
    CHECKINS: '09:30 text; 14:00 call; 19:00 text',
    VOICE_PAUSE_MS: '5',
    ...overrides,
  });
}

/** Records what would have been texted or dialled. */
export function fakeTelephony() {
  return {
    sms: [],
    calls: [],
    failSms: false,
    erased: [],
    eraseRequested: [],
    async sendSms(to, body, { erase = false } = {}) {
      if (this.failSms) throw new Error('carrier down');
      this.sms.push({ to, body });
      if (erase) this.eraseRequested.push(body);
      return `SM${this.sms.length}`;
    },
    async eraseMessageText(sid) {
      this.erased.push(sid);
    },
    spoken: [],
    async startCall(to, purpose, attempt = 1) {
      this.calls.push({ to, purpose, ...(attempt > 1 && { attempt }) });
      return `CA${this.calls.length}`;
    },
    async speakTo(to, message) {
      if (this.failSms) throw new Error('carrier down');
      this.spoken.push({ to, message });
      return `CA-spoken-${this.spoken.length}`;
    },
  };
}

/**
 * Stands in for the Anthropic client. `script` is a list of replies, used in
 * order: { text, tools: [{name, input}], stop_reason, delayMs } or an Error to throw.
 */
export function fakeAnthropic(script) {
  const requests = [];
  const queue = [...script];
  return {
    requests,
    beta: {
      messages: {
        stream(params, options = {}) {
          requests.push(structuredClone(params));
          const step = queue.shift() ?? { text: 'Bless you.' };
          const listeners = [];
          return {
            on(event, cb) {
              if (event === 'text') listeners.push(cb);
              return this;
            },
            async finalMessage() {
              if (step instanceof Error) throw step;
              const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
              const pieces = step.text ? step.text.match(/\S+\s*/g) : [];
              for (const piece of pieces) {
                await new Promise((r) => setTimeout(r, step.delayMs ?? 0));
                if (options.signal?.aborted) throw abortError();
                for (const cb of listeners) cb(piece);
              }
              if (step.delayMs && !pieces.length) await new Promise((r) => setTimeout(r, step.delayMs));
              if (options.signal?.aborted) throw abortError();
              const content = [];
              if (step.text) content.push({ type: 'text', text: step.text });
              (step.tools ?? []).forEach((t, i) =>
                content.push({ type: 'tool_use', id: `toolu_${requests.length}_${i}`, name: t.name, input: t.input }),
              );
              return {
                content,
                stop_reason: step.stop_reason ?? (step.tools?.length ? 'tool_use' : 'end_turn'),
                stop_details: step.stop_details ?? null,
              };
            },
          };
        },
      },
    },
  };
}

export function setup({ script = [], config = testConfig(), textDebounceMs = 0, retryCallMs = 20 } = {}) {
  const store = new Store(null);
  const telephony = fakeTelephony();
  const anthropic = fakeAnthropic(script);
  const logs = [];
  const log = (line) => logs.push(line);
  const companion = new Companion({
    config,
    store,
    telephony,
    textDebounceMs,
    retryCallMs,
    log,
    makeBrain: (c) => new Brain({ config, store, anthropic, alertFamily: (a) => c.alertFamily(a), log }),
  });
  return { config, store, telephony, anthropic, companion, logs, log };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
