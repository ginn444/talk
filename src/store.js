// A single small JSON file holds everything the companion remembers:
// the conversation log, the notes it keeps about her, and which scheduled
// items have already gone out. One person, low volume: a database would be
// more to run and nothing gained.

import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// Her conversations are private, so keep only what the companion needs to follow the thread.
// Older talk is dropped for good; what matters long-term lives in the notes.
const MAX_MESSAGES = 100;
const MAX_NOTES = 200;
const KEEP_FIRED_DAYS = 14;

function emptyState() {
  return {
    messages: [], // { ts, channel: 'text'|'call', role: 'user'|'assistant', text }
    notes: [], // { ts, text }
    fired: {}, // 'YYYY-MM-DD|<schedule id>' -> ts
    lastInboundAt: null, // last time we heard from her
    lastOutboundAt: null, // last time we reached out to her
    silenceAlertedAt: null,
    alerts: [], // { ts, urgency, message }
  };
}

export class Store {
  /** @param {string|null} dataDir  null keeps everything in memory (tests, simulator) */
  constructor(dataDir) {
    this.file = dataDir ? join(dataDir, 'companion.json') : null;
    this.state = emptyState();
    if (this.file) {
      mkdirSync(dataDir, { recursive: true });
      if (existsSync(this.file)) {
        this.state = { ...emptyState(), ...JSON.parse(readFileSync(this.file, 'utf8')) };
      }
    }
  }

  save() {
    if (!this.file) return;
    // Write-then-rename so a crash mid-write can never leave a half-written file.
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 1));
    renameSync(tmp, this.file);
  }

  addMessage({ channel, role, text, ts = Date.now() }) {
    const clean = text?.trim();
    if (!clean) return null;
    const entry = { ts, channel, role, text: clean };
    this.state.messages.push(entry);
    if (this.state.messages.length > MAX_MESSAGES) {
      this.state.messages.splice(0, this.state.messages.length - MAX_MESSAGES);
    }
    if (role === 'user') {
      this.state.lastInboundAt = ts;
      this.state.silenceAlertedAt = null;
    } else {
      this.state.lastOutboundAt = ts;
    }
    this.save();
    return entry;
  }

  /** Replace or drop a logged entry (used when she talks over the companion mid-sentence). */
  amendMessage(entry, text) {
    if (!entry) return;
    const clean = text?.trim();
    if (clean) {
      entry.text = clean;
    } else {
      const i = this.state.messages.indexOf(entry);
      if (i >= 0) this.state.messages.splice(i, 1);
    }
    this.save();
  }

  recentMessages(limit) {
    return this.state.messages.slice(-limit);
  }

  addNote(text, ts = Date.now()) {
    const clean = text.trim();
    if (!clean) return;
    this.state.notes.push({ ts, text: clean });
    if (this.state.notes.length > MAX_NOTES) this.state.notes.splice(0, this.state.notes.length - MAX_NOTES);
    this.save();
  }

  get notes() {
    return this.state.notes;
  }

  hasFired(key) {
    return key in this.state.fired;
  }

  markFired(key, ts = Date.now()) {
    this.state.fired[key] = ts;
    const cutoff = ts - KEEP_FIRED_DAYS * 86_400_000;
    for (const [k, t] of Object.entries(this.state.fired)) {
      if (t < cutoff) delete this.state.fired[k];
    }
    this.save();
  }

  addAlert(alert, ts = Date.now()) {
    this.state.alerts.push({ ts, ...alert });
    if (this.state.alerts.length > 200) this.state.alerts.shift();
    this.save();
  }

  markSilenceAlerted(ts = Date.now()) {
    this.state.silenceAlertedAt = ts;
    this.save();
  }
}
