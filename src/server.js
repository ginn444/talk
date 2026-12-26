// The web server Twilio talks to: one address for her texts, one for phone
// calls, and a WebSocket for the live conversation during a call.

import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { Brain } from './brain.js';
import { Companion } from './companion.js';
import { ConfigError, loadConfig, loadEnvFile } from './config.js';
import { Scheduler } from './scheduler.js';
import { Store } from './store.js';
import { Telephony } from './telephony.js';
import { VoiceRelay } from './voice.js';

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response/>';
const UNANSWERED = new Set(['no-answer', 'busy', 'failed', 'canceled']);
const SMS_FINISHED = new Set(['delivered', 'undelivered', 'failed']);
const ERASE_INBOUND_AFTER_MS = 5000;

/** Built separately from `listen` so the tests can drive it with fakes. */
export function createApp({ config, store, telephony, companion, relay, log = console.log, eraseInboundAfterMs = ERASE_INBOUND_AFTER_MS }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: false }));

  // Anyone can find a public URL. Only requests signed by our Twilio account get in.
  const fromTwilio = (req, res, next) => {
    const url = `${config.publicUrl}${req.originalUrl}`;
    if (!telephony.validateWebhook(req.get('x-twilio-signature'), url, req.body)) {
      log(`[security] rejected an unsigned request to ${req.path}`);
      return res.status(403).send('Forbidden');
    }
    next();
  };
  const twiml = (res, xml) => res.type('text/xml').send(xml);
  // Her texts are private: wipe their wording from Twilio's records once we have them.
  const erase = (sid) => {
    if (!sid) return;
    telephony.eraseMessageText(sid).catch((err) => log(`[privacy] could not erase a text from Twilio's log: ${err.message}`));
  };

  app.get(['/', '/health'], (_req, res) => res.send('ok'));

  app.post('/sms', fromTwilio, (req, res) => {
    const { From: from, Body: body, NumMedia: numMedia, MessageSid: sid } = req.body;
    if (from === config.mom.phone) {
      companion.receiveText(body, { numMedia: Number(numMedia) || 0 });
      setTimeout(() => erase(sid), eraseInboundAfterMs).unref();
    } else if (from === config.family.phone) {
      companion.receiveFamilyText(body);
    } else {
      log('[sms] ignored a message from an unknown number');
    }
    twiml(res, EMPTY_TWIML); // replies go out as separate messages, never in this response
  });

  // Twilio reports here when a text to her has been delivered (or has failed for good).
  app.post('/sms/status', fromTwilio, (req, res) => {
    if (SMS_FINISHED.has(req.body.MessageStatus)) erase(req.body.MessageSid);
    res.sendStatus(204);
  });

  app.post('/voice', fromTwilio, (req, res) => {
    const { From: from, To: to, Direction: direction = '' } = req.body;
    const outbound = direction.startsWith('outbound');
    // She is the only person this number talks to, whichever way the call goes.
    if ((outbound ? to : from) !== config.mom.phone) {
      log('[call] rejected a call from an unknown number');
      return twiml(res, relay.rejectTwiml());
    }
    twiml(res, relay.twiml(outbound ? String(req.query.purpose || 'checkin') : 'inbound'));
  });

  app.post('/voice/status', fromTwilio, (req, res) => {
    if (UNANSWERED.has(req.body.CallStatus)) {
      log(`[call] not answered (${req.body.CallStatus})`);
      companion
        .callNotAnswered(String(req.query.purpose || 'checkin'), Number(req.query.attempt) || 1)
        .catch((err) => log(`[error] missed-call follow-up failed: ${err.message}`));
    }
    res.sendStatus(204);
  });

  const server = createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const match = /^\/relay\/([0-9a-f]+)$/.exec(new URL(req.url, 'http://localhost').pathname);
    const info = match && relay.claim(match[1]);
    if (!info) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => relay.attach(ws, info));
  });

  return { app, server, wss };
}

export async function main() {
  loadEnvFile();
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`\nSetup problem: ${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }

  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    console.error('\nSetup problem: ANTHROPIC_API_KEY is not set, so the companion would have nothing to say.\n');
    process.exit(1);
  }

  const store = new Store(config.dataDir);
  const telephony = new Telephony(config);
  const companion = new Companion({
    config,
    store,
    telephony,
    makeBrain: (c) => new Brain({ config, store, alertFamily: (alert) => c.alertFamily(alert) }),
  });
  const relay = new VoiceRelay({ config, companion });
  const scheduler = new Scheduler({ config, store, companion });
  const { server } = createApp({ config, store, telephony, companion, relay });

  server.listen(config.port, () => {
    console.log(`${config.companionName} is up for ${config.mom.name} on port ${config.port} (${config.timezone}).`);
    console.log(`Check-ins: ${config.checkins.map((c) => `${c.time} ${c.channel}`).join(', ') || 'none'}`);
    console.log(`Reminders: ${config.reminders.map((r) => `${r.time} "${r.text}"`).join(', ') || 'none'}`);
    console.log(`Texting: ${config.texting ? 'on' : 'off (phone calls only)'}`);
    // Wire the Twilio number to this server ourselves, then start reaching out.
    telephony
      .connectNumber()
      .then(() => console.log(`Connected ${config.twilio.phone} to ${config.publicUrl}. Calls to that number now reach ${config.companionName}.`))
      .catch((err) => {
        console.error(`\nCould not connect the Twilio number automatically: ${err.message}`);
        console.error(`Check TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_PHONE_NUMBER, or set the number's webhooks by hand (docs/twilio-setup.md).\n`);
      });
    scheduler.start();
  });

  const shutdown = () => {
    scheduler.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
