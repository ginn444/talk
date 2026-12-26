// The things the companion does: text her, call her, answer her texts,
// deliver reminders, and tell family when something needs their attention.

import { checkinEvent, fallbackCheckin, reminderText, sanitizeInbound } from './persona.js';
import { shortStamp } from './time.js';

const RECENT_CHAT_MS = 30 * 60 * 1000;
const RETRY_CALL_MS = 10 * 60 * 1000;
const OPT_OUT = /^\s*(stop|stopall|unsubscribe|cancel|end|quit)\s*[.!]?\s*$/i;
const SMS_MAX = 1500; // one message can carry about 1600 characters

/** Break a long message (a whole psalm, say) at sentence ends so each part fits in one text. */
export function splitForSms(body, max = SMS_MAX) {
  const parts = [];
  let rest = body.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    // Prefer the end of a sentence, then a clause, then any space.
    const sentence = Math.max(window.lastIndexOf('. '), window.lastIndexOf('\n'));
    const clause = window.lastIndexOf('; ');
    const space = window.lastIndexOf(' ');
    const at = sentence > max / 2 ? sentence + 1 : clause > max / 2 ? clause + 1 : space > 0 ? space : max;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export class Companion {
  /**
   * @param {object} deps
   * @param {object} deps.config
   * @param {import('./store.js').Store} deps.store
   * @param {{sendSms: Function, startCall: Function}} deps.telephony
   * @param {(companion: Companion) => import('./brain.js').Brain} deps.makeBrain
   * @param {number} [deps.textDebounceMs]  wait this long for follow-up texts before answering
   */
  constructor({ config, store, telephony, makeBrain, textDebounceMs = 4000, retryCallMs = RETRY_CALL_MS, log = console.log }) {
    this.config = config;
    this.store = store;
    this.telephony = telephony;
    this.log = log;
    this.textDebounceMs = textDebounceMs;
    this.retryCallMs = retryCallMs;
    this.brain = makeBrain(this);
    this.activeCalls = 0;
    this.replyTimer = null;
    this.replying = Promise.resolve();
  }

  // ---- reaching family ----

  async alertFamily({ urgency, message }) {
    const { mom, family, companionName } = this.config;
    const label = urgency === 'emergency' ? `URGENT about ${mom.name}` : `About ${mom.name}`;
    const body = `${label}: ${message} (from ${companionName}, her companion)`;
    this.store.addAlert({ urgency, message });
    this.log(`[alert:${urgency}] sent to family`);
    if (this.config.texting) {
      await this.telephony.sendSms(family.phone, body);
    } else {
      // Without texting, ring them and say it.
      const kind = urgency === 'emergency' ? 'an urgent message' : 'a message';
      await this.telephony.speakTo(family.phone, `This is ${companionName}, ${mom.name}'s companion, with ${kind} about ${mom.name}. ${message}`);
    }
  }

  // ---- texting her ----

  async textMom(body) {
    // Her conversation is private: ask the phone company to erase each text from its records once delivered.
    for (const part of splitForSms(body)) await this.telephony.sendSms(this.config.mom.phone, part, { erase: true });
    this.store.addMessage({ channel: 'text', role: 'assistant', text: body });
    this.log('[text →] sent');
  }

  /** She sent a text. Twilio is answered straight away; the reply follows as its own message. */
  receiveText(body, { numMedia = 0 } = {}) {
    let text = sanitizeInbound(body ?? '').trim();
    if (numMedia > 0) {
      text = `${text}\n<system_event>She attached ${numMedia} picture(s), which you cannot see. Tell her so kindly and ask her to describe it.</system_event>`.trim();
    }
    if (!text) return;
    if (this.config.texting && OPT_OUT.test(text)) {
      // Carriers treat these words as "unsubscribe" and block our texts until she sends START.
      this.log('[text] she sent an opt-out keyword; texts to her are now blocked by the carrier');
      this.alertFamily({
        urgency: 'concern',
        message: `She texted "${text}", which phone carriers treat as unsubscribing, so my texts to her are blocked. If that was not what she meant, have her text START to this number. Calls still work.`,
      }).catch((err) => this.log(`[error] could not alert family: ${err.message}`));
      return;
    }
    this.store.addMessage({ channel: 'text', role: 'user', text });
    this.log('[text ←] received');

    // People often send two or three texts in a row. Wait a moment, then answer them together.
    clearTimeout(this.replyTimer);
    this.replyTimer = setTimeout(() => {
      this.replying = this.replying.then(() => this.#replyByText());
    }, this.textDebounceMs);
  }

  async #replyByText() {
    // Skip if a reply has already covered her latest message.
    if (this.store.recentMessages(1)[0]?.role !== 'user') return;
    if (!this.config.texting) {
      // We cannot text back, so ring her. Her message is in the record for the call to pick up.
      if (this.activeCalls === 0) {
        await this.callMom('textback').catch((err) => this.log(`[error] could not ring her back: ${err.message}`));
      }
      return;
    }
    let reply;
    try {
      ({ text: reply } = await this.brain.respond({ channel: 'text' }));
    } catch (err) {
      this.log(`[error] could not get a reply: ${err.message}`);
    }
    try {
      await this.textMom(
        reply || `I'm here, ${this.config.mom.name}. I'm having a little trouble finding my words just now, but I'll write again soon.`,
      );
    } catch (err) {
      this.log(`[error] could not send a text: ${err.message}`);
    }
  }

  /** Resolves once any pending reply has gone out (used by tests and shutdown). */
  async settled() {
    await this.replying;
  }

  // ---- scheduled contact ----

  heardFromHerRecently(now = Date.now()) {
    const last = this.store.state.lastInboundAt;
    return this.activeCalls > 0 || (last !== null && now - last < RECENT_CHAT_MS);
  }

  async runCheckin(item, now = new Date()) {
    if (this.heardFromHerRecently(now.getTime())) {
      this.log(`[checkin] skipped ${item.time} ${item.channel}: already in conversation`);
      return;
    }
    if (item.channel === 'call') {
      await this.callMom('checkin');
      return;
    }
    let text;
    try {
      ({ text } = await this.brain.respond({ channel: 'text', event: checkinEvent(this.config, this.store, now) }));
    } catch (err) {
      this.log(`[error] check-in fell back to a plain greeting: ${err.message}`);
    }
    await this.textMom(text || fallbackCheckin(this.config, now));
  }

  async runReminder(reminder, now = new Date()) {
    if (!this.config.texting) {
      if (this.activeCalls > 0) {
        // She is on the phone with us right now: wait until that call is over.
        setTimeout(() => {
          this.runReminder(reminder).catch((err) => this.log(`[error] reminder failed: ${err.message}`));
        }, this.retryCallMs).unref?.();
        return;
      }
      // Spoken as the first words of a call, exactly as written.
      await this.callMom(`reminder:${reminder.id}`);
      return;
    }
    await this.textMom(reminderText(this.config, reminder, now));
  }

  async callMom(purpose = 'checkin', attempt = 1) {
    const sid = await this.telephony.startCall(this.config.mom.phone, purpose, attempt);
    this.store.state.lastOutboundAt = Date.now();
    this.store.save();
    this.log(`[call → ${this.config.mom.name}] ${purpose} (${sid})`);
  }

  /** A call we placed was not picked up: text her so she knows who it was, or try once more later. */
  async callNotAnswered(purpose = 'checkin', attempt = 1) {
    const { mom, companionName } = this.config;
    if (!this.config.texting) {
      if (attempt >= 2) return; // twice is enough; the next scheduled call will try again
      setTimeout(() => {
        if (this.heardFromHerRecently()) return;
        this.callMom(purpose, attempt + 1).catch((err) => this.log(`[error] second call failed: ${err.message}`));
      }, this.retryCallMs).unref?.();
      return;
    }
    await this.textMom(
      `Hello ${mom.name}, it's ${companionName}. I tried to call you just now. No need to worry! Call me back at this number or send me a message whenever you like.`,
    );
  }

  /** Tell family once if she has been out of touch for too long despite our reaching out. */
  async checkSilence(now = Date.now()) {
    const hours = this.config.noContactAlertHours;
    const s = this.store.state;
    if (!hours || s.silenceAlertedAt || s.lastOutboundAt === null) return;
    // Count from when she last answered, or from our first attempt if she never has.
    const since = s.lastInboundAt ?? s.messages[0]?.ts ?? s.lastOutboundAt;
    if (s.lastInboundAt !== null && s.lastOutboundAt <= s.lastInboundAt) return; // nothing unanswered
    if (now - since < hours * 3_600_000) return;
    this.store.markSilenceAlerted(now);
    const when = s.lastInboundAt ? `since ${shortStamp(this.config.timezone, s.lastInboundAt)}` : 'at all yet';
    await this.alertFamily({
      urgency: 'concern',
      message: `She has not answered my texts or calls ${when}. You may want to check on her.`,
    });
  }

  // ---- text commands from family ----

  async receiveFamilyText(body) {
    const { mom, family, companionName } = this.config;
    const command = (body ?? '').trim().toLowerCase();
    // With texting off we can still receive a command, just not answer it in writing.
    const reply = async (text) => {
      if (this.config.texting) await this.telephony.sendSms(family.phone, text);
    };
    try {
      if (command === 'call') {
        await this.callMom('checkin');
        await reply(`Calling ${mom.name} now.`);
      } else if (command === 'text' && !this.config.texting) {
        this.log('[family] TEXT ignored: texting is off');
      } else if (command === 'text') {
        if (this.heardFromHerRecently()) {
          await reply(`${mom.name} is chatting with me right now, so I did not interrupt.`);
        } else {
          await this.runCheckin({ time: 'now', channel: 'text' }, new Date());
          await reply(`Sent ${mom.name} a message.`);
        }
      } else if (command === 'status') {
        await reply(this.statusLine());
      } else {
        await reply(
          `${companionName} here. Text me: CALL (I'll ring ${mom.name} now), TEXT (I'll send her a check-in now), or STATUS (when I last heard from her).`,
        );
      }
    } catch (err) {
      this.log(`[error] family command "${command}" failed: ${err.message}`);
      await reply(`Sorry, that didn't work: ${err.message}`).catch(() => {});
    }
  }

  statusLine() {
    const { mom, timezone } = this.config;
    const s = this.store.state;
    const heard = s.lastInboundAt ? shortStamp(timezone, s.lastInboundAt) : 'not yet';
    const reached = s.lastOutboundAt ? shortStamp(timezone, s.lastOutboundAt) : 'not yet';
    const lastAlert = s.alerts.at(-1);
    return `Last heard from ${mom.name}: ${heard}. Last reached out: ${reached}.${lastAlert ? ` Last alert (${shortStamp(timezone, lastAlert.ts)}): ${lastAlert.message}` : ''}`;
  }
}
