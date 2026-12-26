import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitForSms } from '../src/companion.js';
import { Scheduler } from '../src/scheduler.js';
import { setup, sleep, testConfig } from './helpers.js';

const HOUR = 3_600_000;
// 09:30 on Monday 21 December 2026 in Chicago (UTC-6).
const MONDAY_0930 = new Date('2026-12-21T15:30:00Z');

test('her text gets a reply, and both are remembered', async () => {
  const { companion, telephony, store, config } = setup({ script: [{ text: 'Good morning, beautiful Ruth!' }] });
  companion.receiveText('Good morning');
  await sleep(10);
  await companion.settled();
  assert.deepEqual(telephony.sms, [{ to: config.mom.phone, body: 'Good morning, beautiful Ruth!' }]);
  assert.deepEqual(store.state.messages.map((m) => [m.role, m.text]), [
    ['user', 'Good morning'],
    ['assistant', 'Good morning, beautiful Ruth!'],
  ]);
});

test('several quick texts are answered once, together', async () => {
  const { companion, telephony, anthropic } = setup({ script: [{ text: 'What a lovely verse.' }], textDebounceMs: 20 });
  companion.receiveText('The Lord is my shepherd');
  companion.receiveText('I shall not want');
  await sleep(60);
  await companion.settled();
  assert.equal(telephony.sms.length, 1);
  assert.equal(anthropic.requests.length, 1);
  assert.equal(anthropic.requests[0].messages.at(-1).content.includes('I shall not want'), true);
});

test('if the model is unreachable she still gets a kind answer', async () => {
  const { companion, telephony } = setup({ script: [new Error('network down'), new Error('x'), new Error('x')] });
  companion.receiveText('Are you there?');
  await sleep(10);
  await companion.settled();
  assert.equal(telephony.sms.length, 1);
  assert.match(telephony.sms[0].body, /I'm here, Ruth/);
});

test('a picture she sends is acknowledged as unseen', async () => {
  const { companion, anthropic } = setup({ script: [{ text: 'Tell me about it!' }] });
  companion.receiveText('', { numMedia: 1 });
  await sleep(10);
  await companion.settled();
  assert.match(anthropic.requests[0].messages.at(-1).content, /attached 1 picture/);
});

test('the scheduler sends each check-in once, in her time zone', async () => {
  const { companion, telephony, store, config, anthropic, log } = setup({ script: [{ text: 'Good morning Ruth, I am Henry.' }] });
  const scheduler = new Scheduler({ config, store, companion, log });

  await scheduler.tick(new Date(MONDAY_0930.getTime() - 60_000)); // 09:29: nothing yet
  assert.equal(telephony.sms.length, 0);

  await scheduler.tick(MONDAY_0930);
  await scheduler.tick(new Date(MONDAY_0930.getTime() + 30_000)); // same minute again
  await scheduler.tick(new Date(MONDAY_0930.getTime() + 5 * 60_000)); // within the catch-up window
  assert.equal(telephony.sms.length, 1);
  assert.equal(telephony.sms[0].to, config.mom.phone);
  // The very first message is an honest introduction.
  assert.match(anthropic.requests[0].messages.at(-1).content, /very first message.*\(an AI\)/s);

  await scheduler.tick(new Date('2026-12-21T20:00:00Z')); // 14:00: the afternoon call
  assert.deepEqual(telephony.calls, [{ to: config.mom.phone, purpose: 'checkin' }]);
});

test('later check-ins offer the verse of the day', async () => {
  const { companion, store, config, anthropic, log } = setup({ script: [{ text: 'Good evening.' }] });
  store.addMessage({ channel: 'text', role: 'user', text: 'hello', ts: MONDAY_0930.getTime() - 24 * HOUR });
  await new Scheduler({ config, store, companion, log }).tick(MONDAY_0930);
  assert.match(anthropic.requests[0].messages.at(-1).content, /morning check-in.*Today's verse to offer/s);
});

test('a missed check-in is not sent late after a long outage', async () => {
  const { companion, telephony, store, config, log } = setup();
  await new Scheduler({ config, store, companion, log }).tick(new Date(MONDAY_0930.getTime() + 45 * 60_000));
  assert.equal(telephony.sms.length, 0);
});

test('check-ins do not interrupt a conversation already under way', async () => {
  const { companion, telephony, store, config, log } = setup();
  store.addMessage({ channel: 'text', role: 'user', text: 'hello', ts: MONDAY_0930.getTime() - 5 * 60_000 });
  await new Scheduler({ config, store, companion, log }).tick(MONDAY_0930);
  assert.equal(telephony.sms.length, 0);
});

test('a check-in still goes out when the model is down', async () => {
  const { companion, telephony, store, config, log } = setup({ script: [new Error('down'), new Error('down'), new Error('down')] });
  await new Scheduler({ config, store, companion, log }).tick(MONDAY_0930);
  assert.equal(telephony.sms[0].body, "Good morning, Ruth. It's Henry, thinking of you. How are you feeling today?");
});

test('reminders go out word for word, on their days only', async () => {
  const config = testConfig({ CHECKINS: '', REMINDERS: '09:30 mon: Take your morning pills; 09:30 tue: Trash day' });
  const { companion, telephony, store, log } = setup({ config });
  await new Scheduler({ config, store, companion, log }).tick(MONDAY_0930);
  assert.deepEqual(telephony.sms.map((s) => s.body), ['Good morning, Ruth. A little reminder from Sam: Take your morning pills']);
  assert.equal(store.state.messages[0].text, telephony.sms[0].body);
});

test('a failed send is not retried every tick', async () => {
  const { companion, telephony, store, config, logs, log } = setup();
  telephony.failSms = true;
  const scheduler = new Scheduler({ config, store, companion, log });
  await scheduler.tick(MONDAY_0930);
  telephony.failSms = false;
  await scheduler.tick(new Date(MONDAY_0930.getTime() + 60_000));
  assert.equal(telephony.sms.length, 0);
  assert.ok(logs.some((l) => l.includes('[error] checkin at 09:30 failed')));
});

test('family is told once when she goes quiet, and again only after she resurfaces', async () => {
  const { companion, telephony, store, config } = setup();
  const t0 = MONDAY_0930.getTime();
  store.addMessage({ channel: 'text', role: 'user', text: 'goodnight', ts: t0 });
  store.addMessage({ channel: 'text', role: 'assistant', text: 'Goodnight Ruth', ts: t0 + 1000 });

  await companion.checkSilence(t0 + 35 * HOUR);
  assert.equal(telephony.sms.length, 0);

  await companion.checkSilence(t0 + 37 * HOUR);
  await companion.checkSilence(t0 + 38 * HOUR);
  assert.equal(telephony.sms.length, 1);
  assert.equal(telephony.sms[0].to, config.family.phone);
  assert.match(telephony.sms[0].body, /^About Ruth: She has not answered my texts or calls since Monday, Dec 21, 9:30 AM/);

  store.addMessage({ channel: 'text', role: 'user', text: 'I was at my sisters', ts: t0 + 40 * HOUR });
  store.addMessage({ channel: 'text', role: 'assistant', text: 'How lovely', ts: t0 + 40 * HOUR + 1000 });
  await companion.checkSilence(t0 + 80 * HOUR);
  assert.equal(telephony.sms.length, 2);
});

test('silence alerts wait for daytime', async () => {
  const { companion, telephony, store, config, log } = setup({ config: testConfig({ CHECKINS: '' }) });
  const t0 = new Date('2026-12-19T15:30:00Z').getTime();
  store.addMessage({ channel: 'text', role: 'user', text: 'hi', ts: t0 });
  store.addMessage({ channel: 'text', role: 'assistant', text: 'hello', ts: t0 + 1000 });
  const scheduler = new Scheduler({ config, store, companion, log });
  await scheduler.tick(new Date('2026-12-21T09:00:00Z')); // 3 AM in Chicago
  assert.equal(telephony.sms.length, 0);
  await scheduler.tick(MONDAY_0930);
  assert.equal(telephony.sms.length, 1);
});

test('family can text CALL, TEXT and STATUS', async () => {
  const { companion, telephony, config } = setup({ script: [{ text: 'Hello Ruth!' }] });
  await companion.receiveFamilyText(' Call ');
  assert.deepEqual(telephony.calls, [{ to: config.mom.phone, purpose: 'checkin' }]);
  assert.deepEqual(telephony.sms.at(-1), { to: config.family.phone, body: 'Calling Ruth now.' });

  await companion.receiveFamilyText('TEXT');
  assert.deepEqual(telephony.sms.slice(-2), [
    { to: config.mom.phone, body: 'Hello Ruth!' },
    { to: config.family.phone, body: 'Sent Ruth a message.' },
  ]);

  await companion.receiveFamilyText('status');
  assert.match(telephony.sms.at(-1).body, /Last heard from Ruth: not yet\. Last reached out: /);

  await companion.receiveFamilyText('how is she?');
  assert.match(telephony.sms.at(-1).body, /CALL .* TEXT .* STATUS/);
});

test('an unanswered call is followed by a friendly text', async () => {
  const { companion, telephony, config } = setup();
  await companion.callNotAnswered();
  assert.equal(telephony.sms[0].to, config.mom.phone);
  assert.match(telephony.sms[0].body, /I tried to call you just now/);
});

test('a long passage is split into several texts at sentence ends', async () => {
  const verse = 'The Lord is my shepherd; I shall not want. ';
  const long = verse.repeat(60).trim();
  const parts = splitForSms(long);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 1500 && p.endsWith('want.')));
  assert.equal(parts.join(' '), long);

  const { companion, telephony, store } = setup();
  await companion.textMom(long);
  assert.equal(telephony.sms.length, parts.length);
  assert.equal(store.state.messages.length, 1); // remembered as the one message it was
});

test('STOP is not conversation: family is told that texts are now blocked', async () => {
  const { companion, telephony, store, config, anthropic } = setup();
  companion.receiveText(' Stop ');
  await sleep(10);
  await companion.settled();
  assert.equal(anthropic.requests.length, 0);
  assert.equal(store.state.messages.length, 0);
  assert.equal(telephony.sms.length, 1);
  assert.equal(telephony.sms[0].to, config.family.phone);
  assert.match(telephony.sms[0].body, /text START/);

  // The word inside a sentence is just conversation.
  companion.receiveText('I had to stop and rest');
  await sleep(10);
  await companion.settled();
  assert.equal(anthropic.requests.length, 1);
});

test('only recent conversation is kept; older talk is gone for good', () => {
  const { store } = setup();
  for (let i = 0; i < 130; i++) store.addMessage({ channel: 'text', role: i % 2 ? 'assistant' : 'user', text: `message ${i}` });
  assert.equal(store.state.messages.length, 100);
  assert.equal(store.state.messages[0].text, 'message 30');
});

test('alerts to family are not routed through the erase-on-delivery path, texts to her are', async () => {
  const { companion, telephony } = setup();
  await companion.alertFamily({ urgency: 'concern', message: 'She feels dizzy.' });
  assert.deepEqual(telephony.eraseRequested, []);
  await companion.textMom('Good morning, Ruth.');
  assert.deepEqual(telephony.eraseRequested, ['Good morning, Ruth.']);
});
