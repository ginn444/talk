import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigError, normalizePhone, parseCheckins } from '../src/config.js';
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

test('bad schedule entries are explained, not silently dropped', () => {
  assert.throws(() => parseCheckins('25:00 text'), ConfigError);
  assert.throws(() => parseCheckins('09:00 fax'), ConfigError);
  assert.throws(() => parseCheckins('09:00 text someday'), ConfigError);
});

test('phone numbers are normalised', () => {
  assert.equal(normalizePhone('(555) 010-0001', 'x'), '+15550100001');
  assert.equal(normalizePhone('1-555-010-0001', 'x'), '+15550100001');
  assert.equal(normalizePhone('+44 20 7946 0958', 'x'), '+442079460958');
  assert.throws(() => normalizePhone('12345', 'x'), ConfigError);
});

test('missing settings are listed together', () => {
  assert.throws(() => testConfig({ MOM_NAME: '', PUBLIC_URL: '' }), /PUBLIC_URL, MOM_NAME/);
  assert.throws(() => testConfig({ TIMEZONE: 'Mars/Olympus' }), /TIMEZONE/);
  assert.throws(() => testConfig({ FAMILY_PHONE: '5550100001' }), /different/);
});
