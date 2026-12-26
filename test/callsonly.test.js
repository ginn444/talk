// The default way to run: phone calls only, which needs no carrier registration.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { callGreeting } from '../src/persona.js';
import { Scheduler } from '../src/scheduler.js';
import { VoiceRelay } from '../src/voice.js';
import { setup, sleep, testConfig } from './helpers.js';

const MONDAY_0930 = new Date('2026-12-21T15:30:00Z'); // 09:30 in Chicago
const callsOnly = (overrides = {}) => testConfig({ TEXTING: '', ...overrides });

test('texting is off unless switched on, and every check-in becomes a call', () => {
  const config = callsOnly({ CHECKINS: '09:30 text; 14:00 call' });
  assert.equal(config.texting, false);
  assert.deepEqual(config.checkins.map((c) => c.channel), ['call', 'call']);
  assert.deepEqual(callsOnly({ CHECKINS: undefined }).checkins.map((c) => `${c.time} ${c.channel}`), ['10:00 call', '15:00 call', '19:00 call']);
  assert.equal(testConfig({ TEXTING: 'on' }).texting, true);
});

test('the host can supply the public address so it need not be typed in', () => {
  const base = { MOM_NAME: 'Ruth', MOM_PHONE: '5550100001', FAMILY_NAME: 'Sam', FAMILY_PHONE: '5550100002', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_PHONE_NUMBER: '5550100003' };
  assert.equal(loadConfig({ ...base, RENDER_EXTERNAL_URL: 'https://henry.onrender.com' }).publicUrl, 'https://henry.onrender.com');
  assert.equal(loadConfig({ ...base, RAILWAY_PUBLIC_DOMAIN: 'henry.up.railway.app' }).publicUrl, 'https://henry.up.railway.app');
  assert.equal(loadConfig({ ...base, PUBLIC_URL: 'https://mine.example/', RENDER_EXTERNAL_URL: 'https://other.example' }).publicUrl, 'https://mine.example');
  assert.throws(() => loadConfig(base), /PUBLIC_URL/);
});

test('a scheduled check-in rings her and sends no text', async () => {
  const config = callsOnly();
  const { companion, telephony, store, log } = setup({ config });
  await new Scheduler({ config, store, companion, log }).tick(MONDAY_0930);
  assert.deepEqual(telephony.calls, [{ to: config.mom.phone, purpose: 'checkin' }]);
  assert.equal(telephony.sms.length, 0);
});

test('the first call ever opens with an honest introduction', () => {
  const config = callsOnly();
  const { companion } = setup({ config });
  const relay = new VoiceRelay({ config, companion, log: () => {} });
  assert.match(relay.twiml('checkin'), /welcomeGreeting="Hello Ruth, my name is Henry\. Sam asked me to ring you[^"]*computer companion, not a person/);
  companion.store.addMessage({ channel: 'call', role: 'user', text: 'hello' });
  assert.doesNotMatch(relay.twiml('checkin'), /my name is Henry/);
});

test('a reminder is spoken word for word as the opening of a call', async () => {
  const config = callsOnly({ CHECKINS: '', REMINDERS: '09:30 daily: Time for your morning pills' });
  const { companion, telephony, store, log } = setup({ config });
  store.addMessage({ channel: 'call', role: 'user', text: 'hello', ts: MONDAY_0930.getTime() - 86_400_000 });
  await new Scheduler({ config, store, companion, log }).tick(MONDAY_0930);
  const [call] = telephony.calls;
  assert.equal(call.purpose, `reminder:${config.reminders[0].id}`);
  assert.equal(telephony.sms.length, 0);
  assert.equal(
    callGreeting(config, call.purpose, { now: MONDAY_0930 }),
    "Good morning, Ruth. A little reminder from Sam: Time for your morning pills. It's Henry calling. How are you this morning?",
  );
});

test('a reminder waits if she is already on the phone with the companion', async () => {
  const config = callsOnly({ CHECKINS: '', REMINDERS: '09:30 daily: Take your pills' });
  const { companion, telephony } = setup({ config, retryCallMs: 20 });
  companion.activeCalls = 1;
  await companion.runReminder(config.reminders[0]);
  assert.equal(telephony.calls.length, 0);
  companion.activeCalls = 0;
  await sleep(40);
  assert.equal(telephony.calls.length, 1);
});

test('an unanswered call is tried once more, and only once', async () => {
  const { companion, telephony, config } = setup({ config: callsOnly(), retryCallMs: 20 });
  await companion.callNotAnswered('checkin', 1);
  assert.equal(telephony.calls.length, 0);
  await sleep(40);
  assert.deepEqual(telephony.calls, [{ to: config.mom.phone, purpose: 'checkin', attempt: 2 }]);
  await companion.callNotAnswered('checkin', 2);
  await sleep(40);
  assert.equal(telephony.calls.length, 1);
  assert.equal(telephony.sms.length, 0);
});

test('the second try is dropped if she has been in touch meanwhile', async () => {
  const { companion, telephony, store } = setup({ config: callsOnly(), retryCallMs: 20 });
  await companion.callNotAnswered('checkin', 1);
  store.addMessage({ channel: 'call', role: 'user', text: 'I called you back' });
  await sleep(40);
  assert.equal(telephony.calls.length, 0);
});

test('family alerts arrive as a spoken phone call', async () => {
  const { companion, telephony, config, anthropic, store } = setup({
    config: callsOnly(),
    script: [
      { tools: [{ name: 'alert_family', input: { urgency: 'emergency', message: 'She fell and cannot get up.' } }] },
      { text: 'Ruth, please call 911 right now. I am ringing Sam.' },
    ],
  });
  store.addMessage({ channel: 'call', role: 'user', text: 'I fell and cannot get up' });
  await companion.brain.respond({ channel: 'call' });
  assert.equal(telephony.sms.length, 0);
  assert.deepEqual(telephony.spoken, [
    { to: config.family.phone, message: "This is Henry, Ruth's companion, with an urgent message about Ruth. She fell and cannot get up." },
  ]);
  assert.match(anthropic.requests[1].messages.at(-1).content[0].content, /Sam is being phoned/);
  assert.match(anthropic.requests[0].system[0].text, /keeps Ruth company by phone\./);
  assert.match(anthropic.requests[0].system[1].text, /You cannot send text messages/);
});

test('if she texts anyway, the companion rings her back instead of going silent', async () => {
  const { companion, telephony, store, config, anthropic } = setup({ config: callsOnly() });
  companion.receiveText('Are you there Henry');
  await sleep(10);
  await companion.settled();
  assert.deepEqual(telephony.calls, [{ to: config.mom.phone, purpose: 'textback' }]);
  assert.equal(telephony.sms.length, 0);
  assert.equal(anthropic.requests.length, 0);
  assert.equal(store.state.messages[0].text, 'Are you there Henry'); // there for the call to answer
  assert.match(callGreeting(config, 'textback'), /I got your message, and I thought I would ring you/);
});

test('family can still text CALL; nothing is texted back', async () => {
  const { companion, telephony, config } = setup({ config: callsOnly() });
  await companion.receiveFamilyText('call');
  await companion.receiveFamilyText('text');
  await companion.receiveFamilyText('status');
  assert.deepEqual(telephony.calls, [{ to: config.mom.phone, purpose: 'checkin' }]);
  assert.equal(telephony.sms.length, 0);
});
