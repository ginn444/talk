import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CallSession } from '../src/voice.js';
import { setup, sleep } from './helpers.js';

function fakeSocket() {
  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.sent = [];
  ws.send = (data) => ws.sent.push(JSON.parse(data));
  ws.receive = (message) => ws.emit('message', Buffer.from(JSON.stringify(message)));
  return ws;
}

test('a silent line gets one gentle check, then a goodbye and a hang-up', async () => {
  const { config, companion, store, log } = setup();
  const ws = fakeSocket();
  new CallSession({
    ws,
    info: { purpose: 'checkin', greeting: 'Hello Ruth.' },
    config,
    companion,
    log,
    idleMs: 30,
    pace: { baseMs: 0, perCharMs: 0 },
  });
  ws.receive({ type: 'setup', callSid: 'CA1' });

  await sleep(50);
  assert.deepEqual(ws.sent, [{ type: 'text', token: 'Are you still there, Ruth? Take all the time you need.', last: true }]);

  await sleep(60);
  assert.match(ws.sent[1].token, /I'll let you go for now, Ruth/);
  assert.deepEqual(ws.sent.at(-1), { type: 'end' });
  assert.equal(store.state.messages.length, 3);

  ws.emit('close');
  assert.equal(companion.activeCalls, 0);
});

test('her last words are kept even if she hangs up before the reply', async () => {
  const { config, companion, store, log } = setup({ script: [{ text: 'never said', delayMs: 50 }] });
  config.voicePauseMs = 40;
  const ws = fakeSocket();
  new CallSession({ ws, info: { purpose: 'inbound', greeting: 'Hello Ruth.' }, config, companion, log });
  ws.receive({ type: 'setup' });
  ws.receive({ type: 'prompt', voicePrompt: 'I have to go the doorbell rang', last: true });
  ws.emit('close');
  await sleep(60);
  assert.deepEqual(store.state.messages.map((m) => m.text), ['Hello Ruth.', 'I have to go the doorbell rang']);
});

test('garbage on the socket is ignored', () => {
  const { config, companion, log } = setup();
  const ws = fakeSocket();
  new CallSession({ ws, info: { purpose: 'inbound', greeting: 'Hi.' }, config, companion, log });
  ws.emit('message', Buffer.from('not json'));
  ws.receive({ type: 'dtmf', digit: '1' });
  ws.receive({ type: 'prompt', voicePrompt: 'partial', last: false });
  ws.emit('close');
  assert.equal(ws.sent.length, 0);
});
