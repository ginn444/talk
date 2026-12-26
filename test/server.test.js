import { test } from 'node:test';
import assert from 'node:assert/strict';
import twilio from 'twilio';
import WebSocket from 'ws';
import { createApp } from '../src/server.js';
import { VoiceRelay } from '../src/voice.js';
import { AUTH_TOKEN, setup, sleep } from './helpers.js';

/** Start the real server on a free port, with the fake phone company and fake model behind it. */
async function start(options) {
  const ctx = setup(options);
  ctx.telephony.validateWebhook = (signature, url, params) =>
    twilio.validateRequest(AUTH_TOKEN, signature ?? '', url, params ?? {});
  const relay = new VoiceRelay({ config: ctx.config, companion: ctx.companion, log: ctx.log });
  const { server } = createApp({ ...ctx, relay, eraseInboundAfterMs: 0 });
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;

  /** POST a form the way Twilio does, signed for the public URL. */
  const post = (path, params, { sign = true } = {}) =>
    fetch(`http://localhost:${port}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...(sign && { 'x-twilio-signature': twilio.getExpectedTwilioSignature(AUTH_TOKEN, `${ctx.config.publicUrl}${path}`, params) }),
      },
      body: new URLSearchParams(params),
    });

  /** Open the relay socket named in a TwiML response, collecting what the server sends. */
  const openRelay = async (xml) => {
    const url = /url="wss:\/\/companion\.example(\/relay\/[0-9a-f]+)"/.exec(xml)[1];
    const ws = new WebSocket(`ws://localhost:${port}${url}`);
    const received = [];
    ws.on('message', (d) => received.push(JSON.parse(d.toString())));
    await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
    const send = (m) => ws.send(JSON.stringify(m));
    send({ type: 'setup', callSid: 'CA123' });
    await sleep(20);
    return { ws, received, send, url };
  };

  return { ...ctx, relay, port, post, openRelay, stop: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

const spoken = (received) => received.filter((m) => m.type === 'text').map((m) => m.token).join('');

test('requests without a valid Twilio signature are refused', async (t) => {
  const s = await start();
  t.after(s.stop);
  const res = await s.post('/sms', { From: s.config.mom.phone, Body: 'hello' }, { sign: false });
  assert.equal(res.status, 403);
  await sleep(10);
  assert.equal(s.store.state.messages.length, 0);
});

test('a text from her is answered; strangers are ignored', async (t) => {
  const s = await start({ script: [{ text: 'Hello, dear Ruth.' }] });
  t.after(s.stop);

  const stranger = await s.post('/sms', { From: '+15559998888', Body: 'WIN A PRIZE' });
  assert.equal(stranger.status, 200);

  const res = await s.post('/sms', { From: s.config.mom.phone, Body: 'Hello Henry', NumMedia: '0' });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<Response\/>/);
  await sleep(30);
  await s.companion.settled();
  assert.deepEqual(s.telephony.sms, [{ to: s.config.mom.phone, body: 'Hello, dear Ruth.' }]);
  assert.equal(s.anthropic.requests.length, 1);
});

test('a text from family is a command, not conversation', async (t) => {
  const s = await start();
  t.after(s.stop);
  await s.post('/sms', { From: s.config.family.phone, Body: 'STATUS' });
  await sleep(30);
  assert.equal(s.telephony.sms[0].to, s.config.family.phone);
  assert.equal(s.store.state.messages.length, 0);
});

test('calls from unknown numbers are rejected', async (t) => {
  const s = await start();
  t.after(s.stop);
  const res = await s.post('/voice', { From: '+15559998888', To: s.config.twilio.phone, Direction: 'inbound' });
  assert.match(await res.text(), /<Reject\/>/);
});

test('an unanswered outbound call becomes a text', async (t) => {
  const s = await start();
  t.after(s.stop);
  const res = await s.post('/voice/status?purpose=checkin', { CallStatus: 'no-answer' });
  assert.equal(res.status, 204);
  await sleep(20);
  assert.match(s.telephony.sms[0].body, /I tried to call you/);
  await s.post('/voice/status?purpose=checkin', { CallStatus: 'completed' });
  await sleep(20);
  assert.equal(s.telephony.sms.length, 1);
});

test('the relay socket needs a fresh single-use token', async (t) => {
  const s = await start();
  t.after(s.stop);
  const fails = (path) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://localhost:${s.port}${path}`);
      ws.once('error', () => resolve(true)).once('open', () => { ws.close(); resolve(false); });
    });
  assert.equal(await fails('/relay/deadbeef'), true);

  const xml = await (await s.post('/voice', { From: s.config.mom.phone, To: s.config.twilio.phone, Direction: 'inbound' })).text();
  const call = await s.openRelay(xml);
  assert.equal(await fails(call.url), true); // same token a second time
  call.ws.close();
});

test('a whole phone call: greeting, conversation, goodbye, hang-up', async (t) => {
  const s = await start({
    script: [
      { text: 'What a comfort that psalm is. What does it mean to you?' },
      { text: 'Bye, Ruth.', tools: [{ name: 'end_call', input: {} }] },
    ],
  });
  t.after(s.stop);

  // We dial her; when she answers, Twilio asks what to do.
  const res = await s.post('/voice?purpose=checkin', { From: s.config.twilio.phone, To: s.config.mom.phone, Direction: 'outbound-api' });
  const xml = await res.text();
  assert.match(xml, /<Connect><ConversationRelay /);
  assert.match(xml, /welcomeGreeting="[^"]*Ruth[^"]*Henry[^"]*"/);
  // A British man's voice for him, American English recognition for her.
  assert.match(xml, /ttsProvider="Google"/);
  assert.match(xml, /voice="en-GB-Chirp3-HD-Charon"/);
  assert.match(xml, /ttsLanguage="en-GB"/);
  assert.match(xml, /transcriptionLanguage="en-US"/);
  assert.equal(/ language=/.test(xml), false);

  const call = await s.openRelay(xml);
  assert.equal(s.companion.activeCalls, 1);

  // She speaks in two breaths; they are answered as one thought.
  call.send({ type: 'prompt', voicePrompt: 'I was reading Psalm twenty three', last: true });
  call.send({ type: 'prompt', voicePrompt: 'this morning', last: true });
  await sleep(80);
  assert.equal(spoken(call.received), 'What a comfort that psalm is. What does it mean to you?');
  assert.deepEqual(call.received.at(-1), { type: 'text', token: '', last: true });
  assert.equal(s.anthropic.requests.length, 1);
  assert.match(s.anthropic.requests[0].messages.at(-1).content, /I was reading Psalm twenty three this morning$/);
  // The spoken greeting is part of what the model sees.
  assert.equal(s.anthropic.requests[0].messages.at(-2).role, 'assistant');

  call.send({ type: 'prompt', voicePrompt: 'Well I had better go now, goodbye', last: true });
  await sleep(80);
  assert.equal(call.received.some((m) => m.type === 'end'), false); // not before the goodbye has been spoken
  await sleep(2500);
  assert.deepEqual(call.received.at(-1), { type: 'end' });

  call.ws.close();
  await sleep(30);
  assert.equal(s.companion.activeCalls, 0);
  assert.deepEqual(
    s.store.state.messages.map((m) => [m.channel, m.role]),
    [['call', 'assistant'], ['call', 'user'], ['call', 'assistant'], ['call', 'user'], ['call', 'assistant']],
  );
});

test('when she talks over the companion, only what she heard is kept', async (t) => {
  const s = await start({
    script: [{ text: 'Let me tell you a long story about the shepherd and his sheep', delayMs: 15 }, { text: 'Of course, go on.' }],
  });
  t.after(s.stop);
  const xml = await (await s.post('/voice', { From: s.config.mom.phone, To: s.config.twilio.phone, Direction: 'inbound' })).text();
  const call = await s.openRelay(xml);

  call.send({ type: 'prompt', voicePrompt: 'Tell me something', last: true });
  await sleep(70); // a few words in...
  call.send({ type: 'interrupt', utteranceUntilInterrupt: 'Let me tell you', durationUntilInterruptMs: 900 });
  call.send({ type: 'prompt', voicePrompt: 'Oh wait I remembered something', last: true });
  await sleep(120);

  const log = s.store.state.messages.map((m) => m.text);
  assert.deepEqual(log.slice(1), ['Tell me something', 'Let me tell you', 'Oh wait I remembered something', 'Of course, go on.']);
  call.ws.close();
});

test('words she adds while the reply is still being thought of restart the reply', async (t) => {
  const s = await start({ script: [{ text: '', delayMs: 60 }, { text: 'Tell me about your sister.' }] });
  t.after(s.stop);
  const xml = await (await s.post('/voice', { From: s.config.mom.phone, To: s.config.twilio.phone, Direction: 'inbound' })).text();
  const call = await s.openRelay(xml);
  call.send({ type: 'prompt', voicePrompt: 'My sister', last: true });
  await sleep(30);
  call.send({ type: 'prompt', voicePrompt: 'came by on Sunday', last: true });
  await sleep(150);
  assert.equal(spoken(call.received), 'Tell me about your sister.');
  assert.match(s.anthropic.requests[1].messages.at(-1).content, /My sister\n\ncame by on Sunday$/);
  call.ws.close();
});

test('a model failure mid-call is covered with a gentle line', async (t) => {
  const s = await start({ script: [new Error('down'), new Error('down'), new Error('down')] });
  t.after(s.stop);
  const xml = await (await s.post('/voice', { From: s.config.mom.phone, To: s.config.twilio.phone, Direction: 'inbound' })).text();
  const call = await s.openRelay(xml);
  call.send({ type: 'prompt', voicePrompt: 'Hello?', last: true });
  await sleep(80);
  assert.match(spoken(call.received), /lost my train of thought/);
  call.ws.close();
});

test('her words are kept out of the server log and wiped from the phone company record', async (t) => {
  const s = await start({
    script: [
      { text: 'I am so sorry about your knee.', tools: [{ name: 'remember', input: { note: 'Her knee has been hurting.' } }] },
      { text: 'Is it any better today?' },
    ],
  });
  t.after(s.stop);

  await s.post('/sms', { From: s.config.mom.phone, Body: 'My knee hurts and I miss Harold', MessageSid: 'SMinbound1' });
  await sleep(40);
  await s.companion.settled();

  // Nothing she said, nothing we said, and no note text appears in the logs.
  const logs = s.logs.join('\n');
  for (const secret of ['knee', 'Harold', 'sorry', 'better today']) assert.equal(logs.includes(secret), false, secret);

  // Her incoming text is erased at Twilio; our reply is erased once Twilio says it was delivered.
  assert.deepEqual(s.telephony.erased, ['SMinbound1']);
  assert.equal(s.telephony.eraseRequested.length, 1);
  await s.post('/sms/status', { MessageSid: 'SM1', MessageStatus: 'sent' });
  await s.post('/sms/status', { MessageSid: 'SM1', MessageStatus: 'delivered' });
  await sleep(10);
  assert.deepEqual(s.telephony.erased, ['SMinbound1', 'SM1']);
});

test('what is said on a call stays out of the log too', async (t) => {
  const s = await start({ script: [{ text: 'Tell me about your sister.' }] });
  t.after(s.stop);
  const xml = await (await s.post('/voice', { From: s.config.mom.phone, To: s.config.twilio.phone, Direction: 'inbound' })).text();
  const call = await s.openRelay(xml);
  call.send({ type: 'prompt', voicePrompt: 'My sister and I quarrelled', last: true });
  await sleep(80);
  call.ws.close();
  await sleep(20);
  const logs = s.logs.join('\n');
  assert.equal(/quarrel|sister/.test(logs), false);
  assert.match(logs, /\[call\] connected/);
});
