// Drives the real Twilio client library with a stand-in for Twilio's servers,
// to check exactly what we would ask Twilio to do.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Telephony } from '../src/telephony.js';
import { testConfig } from './helpers.js';

function fakeTwilio(respond) {
  const requests = [];
  return {
    requests,
    httpClient: {
      async request(opts) {
        requests.push({ method: opts.method.toUpperCase(), uri: opts.uri, data: opts.data ?? {}, params: opts.params ?? {} });
        return { statusCode: 200, headers: {}, body: respond(opts) ?? {} };
      },
    },
  };
}

test('on start-up the phone number is pointed at this server', async () => {
  const config = testConfig({ TWILIO_ACCOUNT_SID: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
  const twilio = fakeTwilio((opts) =>
    opts.method.toUpperCase() === 'GET'
      ? { incoming_phone_numbers: [{ sid: 'PN11111111111111111111111111111111', phone_number: config.twilio.phone }] }
      : { sid: 'PN11111111111111111111111111111111' },
  );
  await new Telephony(config, { httpClient: twilio.httpClient }).connectNumber();

  const [find, update] = twilio.requests;
  assert.equal(find.method, 'GET');
  assert.match(find.uri, /\/IncomingPhoneNumbers\.json$/);
  assert.equal(find.params.PhoneNumber, '+15550100003');
  assert.equal(update.method, 'POST');
  assert.match(update.uri, /\/IncomingPhoneNumbers\/PN11111111111111111111111111111111\.json$/);
  assert.deepEqual(update.data, {
    VoiceUrl: 'https://companion.example/voice',
    VoiceMethod: 'POST',
    SmsUrl: 'https://companion.example/sms',
    SmsMethod: 'POST',
  });
});

test('a number the account does not own is reported plainly', async () => {
  const twilio = fakeTwilio(() => ({ incoming_phone_numbers: [] }));
  const telephony = new Telephony(testConfig({ TWILIO_ACCOUNT_SID: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }), { httpClient: twilio.httpClient });
  await assert.rejects(telephony.connectNumber(), /does not own \+15550100003/);
  assert.equal(twilio.requests.length, 1);
});

test('calls, spoken alerts, texts and erasing are requested as intended', async () => {
  const config = testConfig({ TWILIO_ACCOUNT_SID: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
  const twilio = fakeTwilio(() => ({ sid: 'XX11111111111111111111111111111111' }));
  const telephony = new Telephony(config, { httpClient: twilio.httpClient });

  await telephony.startCall(config.mom.phone, 'reminder:reminder-0-08:00', 2);
  await telephony.speakTo(config.family.phone, 'She fell & cannot get up.');
  await telephony.sendSms(config.mom.phone, 'Good morning', { erase: true });
  await telephony.sendSms(config.family.phone, 'About Ruth');
  await telephony.eraseMessageText('SM22222222222222222222222222222222');

  const [call, alert, text, plain, erase] = twilio.requests;
  assert.match(call.uri, /\/Calls\.json$/);
  assert.equal(call.data.To, config.mom.phone);
  assert.equal(call.data.Url, 'https://companion.example/voice?purpose=reminder%3Areminder-0-08%3A00&attempt=2');
  assert.equal(call.data.StatusCallback, 'https://companion.example/voice/status?purpose=reminder%3Areminder-0-08%3A00&attempt=2');
  assert.equal(call.data.Timeout, 45);

  assert.equal(alert.data.To, config.family.phone);
  assert.match(alert.data.Twiml, /<Say>She fell &amp; cannot get up\.<\/Say>.*<Say>I will say that once more\. She fell &amp; cannot get up\.<\/Say>/);

  assert.equal(text.data.StatusCallback, 'https://companion.example/sms/status');
  assert.equal(plain.data.StatusCallback, undefined);

  assert.match(erase.uri, /\/Messages\/SM22222222222222222222222222222222\.json$/);
  assert.equal(erase.data.Body, '');
});
