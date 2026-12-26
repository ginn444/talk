import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openTunnel } from '../src/local.js';

function fakeTunnel(script) {
  const file = join(mkdtempSync(join(tmpdir(), 'tunnel-')), 'cloudflared');
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
  return file;
}

test('the tunnel address is read from what the tunnel program prints', async () => {
  const command = fakeTunnel(
    'echo "INF Requesting new quick Tunnel on trycloudflare.com..." >&2\n' +
      'echo "INF |  https://quiet-river-ab12.trycloudflare.com  |" >&2\n' +
      'echo "$@" > "$0.args"\nexec sleep 30',
  );
  const { url, child } = await openTunnel(4321, { command });
  child.kill();
  assert.equal(url, 'https://quiet-river-ab12.trycloudflare.com');
});

test('a missing tunnel program is explained with how to install it', async () => {
  await assert.rejects(openTunnel(4321, { command: '/nonexistent/cloudflared' }), /not installed[\s\S]*brew install cloudflared/);
});

test('a tunnel that dies before giving an address is reported', async () => {
  await assert.rejects(openTunnel(4321, { command: fakeTunnel('exit 3') }), /stopped before it was ready \(exit code 3\)/);
});
