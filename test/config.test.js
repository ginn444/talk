import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigError, normalizePhone, parseCheckins, parseReminders } from '../src/config.js';
import { testConfig } from './helpers.js';

test('check-ins parse times, channels and days', () => {
  const items = parseCheckins('9:30am text; 14:00 call sun; 7pm text weekdays');
  assert.deepEqual(items.map((i) => [i.time, i.channel, i.days]), [
    ['09:30', 'text', null],
    ['14:00', 'call', [0]],
    ['19:00', 'text', [1, 2, 3, 4, 5]],
  ]);
  assert.equal(new Set(items.map((i) => i.id)).size, 3);
});

test('reminders keep the family wording exactly', () => {
  const [a, b] = parseReminders('08:00 daily: Time for your morning pills; 1:00pm tue,thu: Bible study is at 2:00 today');
  assert.deepEqual([a.time, a.days, a.text], ['08:00', null, 'Time for your morning pills']);
  assert.deepEqual([b.time, b.days, b.text], ['13:00', [2, 4], 'Bible study is at 2:00 today']);
});

test('bad schedule entries are explained, not silently dropped', () => {
  assert.throws(() => parseCheckins('25:00 text'), ConfigError);
  assert.throws(() => parseCheckins('09:00 fax'), ConfigError);
  assert.throws(() => parseCheckins('09:00 text someday'), ConfigError);
  assert.throws(() => parseReminders('take pills at 8'), ConfigError);
});

test('phone numbers are normalised', () => {
  assert.equal(normalizePhone('(555) 010-0001', 'x'), '+15550100001');
  assert.equal(normalizePhone('1-555-010-0001', 'x'), '+15550100001');
  assert.equal(normalizePhone('+44 20 7946 0958', 'x'), '+442079460958');
  assert.throws(() => normalizePhone('12345', 'x'), ConfigError);
});

test('missing settings are listed together', () => {
  assert.throws(() => testConfig({ MOM_NAME: '', PUBLIC_URL: '' }), /MOM_NAME, PUBLIC_URL/);
  assert.throws(() => testConfig({ TIMEZONE: 'Mars/Olympus' }), /TIMEZONE/);
  assert.throws(() => testConfig({ FAMILY_PHONE: '5550100001' }), /different/);
});
