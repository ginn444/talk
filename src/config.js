// Everything personal (names, phone numbers, schedule) comes from environment
// variables so none of it ever has to be committed to the repository.

import { existsSync } from 'node:fs';

const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export class ConfigError extends Error {}

/** Load a local .env file when there is one (hosting platforms set real env vars instead). */
export function loadEnvFile(path = '.env') {
  if (existsSync(path)) process.loadEnvFile(path);
}

function parseTime(text, what) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(text.trim());
  // "7pm" and "19:00" are both fine; a bare "7" is ambiguous.
  if (!m || (!m[2] && !m[3])) throw new ConfigError(`${what}: "${text}" is not a time like 09:00 or 2:30pm`);
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? 0);
  const meridiem = m[3]?.toLowerCase();
  if (meridiem) {
    if (hour < 1 || hour > 12) throw new ConfigError(`${what}: "${text}" is not a valid time`);
    if (meridiem === 'pm' && hour !== 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
  }
  if (hour > 23 || minute > 59) throw new ConfigError(`${what}: "${text}" is not a valid time`);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function parseDays(text, what) {
  const t = text.trim().toLowerCase();
  if (!t || t === 'daily' || t === 'everyday' || t === 'every day') return null; // null = every day
  if (t === 'weekdays') return [1, 2, 3, 4, 5];
  if (t === 'weekends') return [0, 6];
  return t.split(/[,\s]+/).filter(Boolean).map((d) => {
    const i = DAY_NAMES.indexOf(d.slice(0, 3));
    if (i < 0) throw new ConfigError(`${what}: "${d}" is not a day (use mon, tue, ... or daily)`);
    return i;
  });
}

/**
 * CHECKINS="09:00 text; 14:00 call; 19:30 text"
 * Optional days after the channel: "10:00 call sun" or "09:00 text weekdays".
 */
export function parseCheckins(raw) {
  return splitEntries(raw).map((entry, i) => {
    const [time, channel = 'text', ...days] = entry.split(/\s+/);
    const ch = channel.toLowerCase();
    if (ch !== 'text' && ch !== 'call') {
      throw new ConfigError(`CHECKINS: "${entry}" must say "text" or "call" after the time`);
    }
    const at = parseTime(time, 'CHECKINS');
    return { id: `checkin-${i}-${at}-${ch}`, time: at, channel: ch, days: parseDays(days.join(' '), 'CHECKINS') };
  });
}

/**
 * REMINDERS="08:00 daily: Time for your morning pills; 13:00 tue,thu: Bible study is at 2 today"
 * The wording after the colon is sent to her exactly as written.
 */
export function parseReminders(raw) {
  return splitEntries(raw).map((entry, i) => {
    const m = /^(\S+(?:\s*[ap]m)?)\s*([^:]*):\s*(.+)$/is.exec(entry);
    if (!m) throw new ConfigError(`REMINDERS: "${entry}" should look like "08:00 daily: Take your pills"`);
    const at = parseTime(m[1], 'REMINDERS');
    return { id: `reminder-${i}-${at}`, time: at, days: parseDays(m[2], 'REMINDERS'), text: m[3].trim() };
  });
}

function splitEntries(raw) {
  return (raw ?? '').split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
}

/** Normalise a phone number to E.164 (+15551234567). Bare 10-digit numbers are assumed to be US/Canada. */
export function normalizePhone(raw, what) {
  if (!raw) return '';
  const digits = raw.replace(/[^\d+]/g, '');
  if (/^\+\d{8,15}$/.test(digits)) return digits;
  if (/^\d{10}$/.test(digits)) return `+1${digits}`;
  if (/^1\d{10}$/.test(digits)) return `+${digits}`;
  throw new ConfigError(`${what}: "${raw}" is not a phone number I understand (try +15551234567)`);
}

function assertTimeZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    throw new ConfigError(`TIMEZONE: "${tz}" is not a valid time zone (try America/Chicago)`);
  }
}

function number(env, key, fallback) {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new ConfigError(`${key}: "${raw}" is not a number`);
  return n;
}

/**
 * @param {Record<string,string|undefined>} env
 * @param {{requireTelephony?: boolean}} opts  the terminal simulator runs without Twilio
 */
export function loadConfig(env = process.env, { requireTelephony = true } = {}) {
  const missing = [];
  const need = (key) => {
    const v = env[key]?.trim();
    if (!v) missing.push(key);
    return v ?? '';
  };

  // Texting a US mobile from software needs carrier registration; phone calls do not.
  // So calls are the default, and texting is switched on once that registration is done.
  const texting = /^(on|true|yes|1)$/i.test(env.TEXTING?.trim() ?? '');
  // Hosts such as Render and Railway tell the app its own address, so it need not be typed in.
  const publicUrl =
    env.PUBLIC_URL?.trim() ||
    env.RENDER_EXTERNAL_URL?.trim() ||
    (env.RAILWAY_PUBLIC_DOMAIN?.trim() ? `https://${env.RAILWAY_PUBLIC_DOMAIN.trim()}` : '');
  if (requireTelephony && !publicUrl) missing.push('PUBLIC_URL');

  const config = {
    texting,
    mom: {
      name: need('MOM_NAME'),
      phone: requireTelephony ? need('MOM_PHONE') : (env.MOM_PHONE ?? ''),
      about: env.ABOUT_MOM?.trim() ?? '',
    },
    family: {
      name: need('FAMILY_NAME'),
      relation: env.FAMILY_RELATION?.trim() || 'child',
      phone: requireTelephony ? need('FAMILY_PHONE') : (env.FAMILY_PHONE ?? ''),
    },
    companionName: env.COMPANION_NAME?.trim() || 'Henry',
    bibleTranslation: env.BIBLE_TRANSLATION?.trim() || 'King James Version',
    timezone: env.TIMEZONE?.trim() || 'America/Chicago',
    checkins: parseCheckins(env.CHECKINS ?? (texting ? '09:30 text; 14:00 call; 19:00 text' : '10:00 call; 15:00 call; 19:00 call')),
    reminders: parseReminders(env.REMINDERS ?? ''),
    noContactAlertHours: number(env, 'NO_CONTACT_ALERT_HOURS', 36),
    maxCallMinutes: number(env, 'MAX_CALL_MINUTES', 45),
    voicePauseMs: number(env, 'VOICE_PAUSE_MS', 700),
    model: env.CLAUDE_MODEL?.trim() || 'claude-opus-5-6',
    voiceModel: env.VOICE_MODEL?.trim() || env.CLAUDE_MODEL?.trim() || 'claude-opus-5-6',
    tts: {
      // A British man's voice. The voice id belongs to the provider, so change the two together.
      provider: env.TTS_PROVIDER?.trim() || 'Google',
      voice: env.TTS_VOICE?.trim() || 'en-GB-Chirp3-HD-Charon',
      language: env.TTS_LANGUAGE?.trim() || 'en-GB', // the accent the companion speaks in
      description: env.VOICE_DESCRIPTION?.trim() || 'a British man',
      listenLanguage: env.LISTEN_LANGUAGE?.trim() || 'en-US', // the accent SHE speaks in
      extra: {},
    },
    twilio: {
      accountSid: requireTelephony ? need('TWILIO_ACCOUNT_SID') : '',
      authToken: requireTelephony ? need('TWILIO_AUTH_TOKEN') : '',
      phone: requireTelephony ? need('TWILIO_PHONE_NUMBER') : '',
    },
    publicUrl: publicUrl.replace(/\/+$/, ''),
    port: number(env, 'PORT', 3000),
    dataDir: env.DATA_DIR?.trim() || './data',
  };

  if (missing.length) {
    throw new ConfigError(`Missing required settings: ${missing.join(', ')}. See .env.example.`);
  }

  if (env.RELAY_EXTRA_ATTRIBUTES?.trim()) {
    try {
      config.tts.extra = JSON.parse(env.RELAY_EXTRA_ATTRIBUTES);
    } catch {
      throw new ConfigError('RELAY_EXTRA_ATTRIBUTES must be JSON, e.g. {"interruptSensitivity":"low"}');
    }
  }

  // With texting off, every check-in is a phone call.
  if (!texting) for (const item of config.checkins) item.channel = 'call';

  assertTimeZone(config.timezone);
  config.mom.phone = normalizePhone(config.mom.phone, 'MOM_PHONE');
  config.family.phone = normalizePhone(config.family.phone, 'FAMILY_PHONE');
  config.twilio.phone = normalizePhone(config.twilio.phone, 'TWILIO_PHONE_NUMBER');
  if (requireTelephony) {
    if (!/^https:\/\//.test(config.publicUrl)) {
      throw new ConfigError('PUBLIC_URL must start with https:// (Twilio needs a secure public address)');
    }
    if (config.mom.phone === config.family.phone) {
      throw new ConfigError('MOM_PHONE and FAMILY_PHONE must be different numbers');
    }
  }
  return config;
}
