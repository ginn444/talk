// Runs the real Anthropic SDK against a tiny local server that speaks the
// streaming wire format, to prove the request we build is one the SDK accepts
// and that streamed text, tool calls and aborts come back the way brain.js expects.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import Anthropic from '@anthropic-ai/sdk';
import { Brain } from '../src/brain.js';
import { Store } from '../src/store.js';
import { testConfig } from './helpers.js';

function sse(res, events) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.end();
}

function reply({ text, tool }) {
  const events = [
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    ...text.match(/\S+\s*/g).map((piece) => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: piece } })),
    { type: 'content_block_stop', index: 1 },
  ];
  if (tool) {
    events.push(
      { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: tool.name, input: {} } },
      { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: JSON.stringify(tool.input) } },
      { type: 'content_block_stop', index: 2 },
    );
  }
  events.push(
    { type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  );
  return events;
}

test('the real SDK sends our request and streams the reply back through the tool loop', async (t) => {
  const seen = [];
  const replies = [
    reply({ text: 'Harold sounds like a dear man.', tool: { name: 'remember', input: { note: 'Her husband was Harold.' } } }),
    reply({ text: 'What did he love to sing?' }),
  ];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
      sse(res, replies.shift());
    });
  });
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());

  const config = testConfig();
  const store = new Store(null);
  store.addMessage({ channel: 'text', role: 'user', text: 'My Harold loved to sing' });
  const brain = new Brain({
    config,
    store,
    alertFamily: async () => {},
    log: () => {},
    anthropic: new Anthropic({ apiKey: 'test-key', baseURL: `http://localhost:${server.address().port}`, maxRetries: 0 }),
  });

  const pieces = [];
  const result = await brain.respond({ channel: 'text', onText: (d) => pieces.push(d) });
  assert.equal(result.text, 'Harold sounds like a dear man. What did he love to sing?');
  assert.ok(pieces.length > 4);
  assert.deepEqual(store.notes.map((n) => n.text), ['Her husband was Harold.']);

  const [first, second] = seen;
  assert.match(first.url, /^\/v1\/messages/);
  assert.match(first.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
  assert.equal(first.body.model, 'claude-opus-5-6');
  assert.equal(first.body.stream, true);
  assert.equal(first.body.fallbacks, 'default');
  assert.deepEqual(first.body.output_config, { effort: 'low' });
  assert.equal(first.body.betas, undefined); // sent as a header, not in the body
  assert.equal(first.body.tools[0].eager_input_streaming, true);

  // The tool round-trip replays the assistant turn unchanged (thinking block included) plus the result.
  const [assistant, toolResult] = second.body.messages.slice(-2);
  assert.deepEqual(assistant.content.map((b) => b.type), ['thinking', 'text', 'tool_use']);
  assert.deepEqual(assistant.content[2].input, { note: 'Her husband was Harold.' });
  assert.equal(toolResult.content[0].tool_use_id, 'toolu_1');
});

test('aborting really cancels the request in the SDK', async (t) => {
  const server = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const events = reply({ text: 'one two three four five six seven eight' });
    let i = 0;
    const timer = setInterval(() => {
      if (i >= events.length) return clearInterval(timer);
      res.write(`event: ${events[i].type}\ndata: ${JSON.stringify(events[i])}\n\n`);
      i++;
    }, 15);
    res.on('close', () => clearInterval(timer));
  });
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });

  const store = new Store(null);
  store.addMessage({ channel: 'call', role: 'user', text: 'hello' });
  const brain = new Brain({
    config: testConfig(),
    store,
    alertFamily: async () => {},
    log: () => {},
    anthropic: new Anthropic({ apiKey: 'test-key', baseURL: `http://localhost:${server.address().port}`, maxRetries: 0 }),
  });
  const abort = new AbortController();
  let count = 0;
  const result = await brain.respond({ channel: 'call', signal: abort.signal, onText: () => { if (++count === 2) abort.abort(); } });
  assert.equal(result.aborted, true);
  assert.equal(result.text, 'one two ');
});
