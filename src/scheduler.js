// Starts the conversations. A plain once-a-minute check against her local
// clock: simple, and it survives restarts because every item that goes out
// is recorded in the store.

import { localParts } from './time.js';

const TICK_MS = 30 * 1000;
const WAKING_HOURS = [8 * 60, 21 * 60]; // never text family about silence in the middle of the night

function minutesOf(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export class Scheduler {
  /** @param {number} [deps.catchUpMinutes]  still send an item this long after its time (e.g. after a restart) */
  constructor({ config, store, companion, catchUpMinutes = 10, log = console.log }) {
    this.config = config;
    this.store = store;
    this.companion = companion;
    this.catchUpMinutes = catchUpMinutes;
    this.log = log;
    this.timer = null;
    this.running = false;
  }

  /** Items due right now that have not gone out yet today. */
  due(now = new Date()) {
    const local = localParts(this.config.timezone, now);
    const items = [
      ...this.config.checkins.map((item) => ({ kind: 'checkin', item })),
      ...this.config.reminders.map((item) => ({ kind: 'reminder', item })),
    ];
    return items
      .filter(({ item }) => {
        if (item.days && !item.days.includes(local.weekday)) return false;
        const late = local.minutes - minutesOf(item.time);
        return late >= 0 && late <= this.catchUpMinutes;
      })
      .map((entry) => ({ ...entry, key: `${local.date}|${entry.item.id}` }))
      .filter(({ key }) => !this.store.hasFired(key));
  }

  async tick(now = new Date()) {
    if (this.running) return; // a slow tick must not overlap the next one
    this.running = true;
    try {
      for (const { kind, item, key } of this.due(now)) {
        // Record first: if sending fails she must not get the same message every 30 seconds.
        this.store.markFired(key, now.getTime());
        try {
          if (kind === 'checkin') await this.companion.runCheckin(item, now);
          else await this.companion.runReminder(item, now);
        } catch (err) {
          this.log(`[error] ${kind} at ${item.time} failed: ${err.message}`);
        }
      }
      const { minutes } = localParts(this.config.timezone, now);
      if (minutes >= WAKING_HOURS[0] && minutes < WAKING_HOURS[1]) {
        await this.companion.checkSilence(now.getTime()).catch((err) => {
          this.log(`[error] silence check failed: ${err.message}`);
        });
      }
    } finally {
      this.running = false;
    }
  }

  start() {
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  stop() {
    clearInterval(this.timer);
  }
}
