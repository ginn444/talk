// Try the companion in a terminal before any phone is involved.
// You play your mom; nothing is texted, called, or saved.
//
//   npm run chat             phone-call style: what would be spoken aloud
//   npm run chat -- --text   texting style (the default once TEXTING=on)
//
// Commands while chatting:  /checkin  /notes  /quit

import { createInterface } from 'node:readline';
import Anthropic from '@anthropic-ai/sdk';
import { Brain } from './brain.js';
import { Companion } from './companion.js';
import { ConfigError, loadConfig, loadEnvFile } from './config.js';
import { callGreeting, checkinEvent } from './persona.js';
import { Store } from './store.js';

loadEnvFile();
let config;
try {
  config = loadConfig(process.env, { requireTelephony: false });
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error(`\nSetup problem: ${err.message}\n`);
  process.exit(1);
}

// Practise the way she will actually be reached: calls unless texting is switched on.
const wantsCall = process.argv.includes('--call') || (!config.texting && !process.argv.includes('--text'));
const channel = wantsCall ? 'call' : 'text';
const store = new Store(null);
const me = config.companionName;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;

// Stand-in for the phone company: show what would have been sent.
const telephony = {
  async sendSms(to, body) {
    if (to === config.family.phone) console.log(dim(`\n[TEXT TO ${config.family.name.toUpperCase()}] ${body}`));
    return 'simulated';
  },
  async startCall() {
    return 'simulated';
  },
  async speakTo(to, message) {
    console.log(dim(`\n[PHONE CALL TO ${config.family.name.toUpperCase()}] ${message}`));
    return 'simulated';
  },
};
const companion = new Companion({
  config,
  store,
  telephony,
  textDebounceMs: 0,
  log: (line) => {
    if (line.startsWith('[note]') || line.startsWith('[error]')) console.log(dim(`\n${line}`));
  },
  makeBrain: (c) => new Brain({ config, store, alertFamily: (a) => c.alertFamily(a), log: (l) => console.log(dim(`\n${l}`)) }),
});

async function turn(event) {
  process.stdout.write(`\n${me}: `);
  const { text, endCall } = await companion.brain.respond({
    channel,
    event,
    onText: (delta) => process.stdout.write(delta),
  });
  process.stdout.write('\n');
  store.addMessage({ channel, role: 'assistant', text });
  return endCall;
}

console.log(dim(`Practice ${channel === 'call' ? 'phone call' : 'text conversation'} with ${me}. You are ${config.mom.name}. Nothing is sent or saved.`));
console.log(dim('Commands: /checkin (a scheduled hello)  /notes (what she has remembered)  /quit\n'));

function explain(err) {
  if (err instanceof Anthropic.AuthenticationError || err.name === 'CredentialsError') {
    return 'No working Claude credentials. Put ANTHROPIC_API_KEY in your .env file (or run "ant auth login").';
  }
  return err.message;
}

try {
  if (channel === 'call') {
    const greeting = callGreeting(config, 'checkin', { first: true });
    store.addMessage({ channel, role: 'assistant', text: greeting });
    console.log(`${me}: ${greeting}`);
  } else {
    await turn(checkinEvent(config, store));
  }
} catch (err) {
  console.error(`\n${explain(err)}\n`);
  process.exit(1);
}

const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: `\n${config.mom.name}: ` });
rl.prompt();
for await (const raw of rl) {
  const line = raw.trim();
  if (line === '/quit') break;
  try {
    if (line === '/notes') {
      console.log(dim(store.notes.map((n) => `- ${n.text}`).join('\n') || '(no notes yet)'));
    } else if (line === '/checkin') {
      await turn(checkinEvent(config, store));
    } else if (line) {
      store.addMessage({ channel, role: 'user', text: line });
      if (await turn()) {
        console.log(dim('\n[the call would hang up here]'));
        break;
      }
    }
  } catch (err) {
    console.error(dim(`\n[error] ${explain(err)}`));
  }
  rl.prompt();
}
rl.close();
