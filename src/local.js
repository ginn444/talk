// Run the companion on your own computer:  npm run local
//
// A phone company can only reach a server that has a public address. This opens
// a free Cloudflare tunnel to this computer, then starts the companion, which
// points the Twilio number at the tunnel by itself. The address changes every
// time this is started, and that is fine for the same reason.
//
// The computer has to stay on and awake for the companion to call her.

import { spawn } from 'node:child_process';
import { loadEnvFile } from './config.js';
import { main } from './server.js';

const ADDRESS = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

/** Start the tunnel and resolve with its public address once it is announced. */
export function openTunnel(port, { command = process.env.TUNNEL_COMMAND || 'cloudflared', timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let seen = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('the tunnel did not report an address within a minute. Check your internet connection and try again.'));
    }, timeoutMs);
    const onData = (chunk) => {
      seen = (seen + chunk).slice(-4000);
      const match = seen.match(ADDRESS);
      if (!match) return;
      clearTimeout(timer);
      child.stdout.off('data', onData);
      child.stderr.off('data', onData);
      child.stdout.resume();
      child.stderr.resume();
      resolve({ url: match[0], child });
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(
        err.code === 'ENOENT'
          ? new Error(
              'Cloudflare\'s free tunnel program, "cloudflared", is not installed.\n' +
                '  Mac:      brew install cloudflared\n' +
                '  Windows:  winget install Cloudflare.cloudflared\n' +
                '  Others:   https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
            )
          : err,
      );
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`the tunnel stopped before it was ready (exit code ${code}).`));
    });
  });
}

async function run() {
  loadEnvFile();
  const port = Number(process.env.PORT) || 3000;
  process.env.DATA_DIR ||= './data';

  let tunnel;
  try {
    tunnel = await openTunnel(port);
  } catch (err) {
    console.error(`\nCould not open a way in from the phone network: ${err.message}\n`);
    process.exit(1);
  }
  process.env.PUBLIC_URL = tunnel.url;
  console.log(`This computer is reachable at ${tunnel.url} for as long as this window stays open.`);

  // If the tunnel dies the phone number points nowhere, so stop and say so plainly.
  tunnel.child.removeAllListeners('exit');
  tunnel.child.on('exit', () => {
    console.error('\nThe tunnel closed, so calls can no longer reach this computer. Run "npm run local" again.\n');
    process.exit(1);
  });
  const closeTunnel = () => tunnel.child.kill();
  process.on('exit', closeTunnel);

  // On a Mac, keep the computer from dozing off while the companion is running.
  if (process.platform === 'darwin') {
    spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {});
  }

  await main();
}

if (process.argv[1]?.endsWith('local.js')) run();
