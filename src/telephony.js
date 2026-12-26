// The only file that talks to Twilio's REST API. Everything else goes through
// this small interface, which is what the tests replace with a fake.

import twilio from 'twilio';

export class Telephony {
  /** @param {object} [options]  passed to the Twilio client (the tests supply a stand-in httpClient) */
  constructor(config, options = {}) {
    this.config = config;
    this.client = twilio(config.twilio.accountSid, config.twilio.authToken, options);
  }

  /** @param {{erase?: boolean}} [opts]  erase: have Twilio tell us when it is delivered, so the text can be wiped from its records */
  async sendSms(to, body, { erase = false } = {}) {
    const message = await this.client.messages.create({
      to,
      from: this.config.twilio.phone,
      body,
      ...(erase && { statusCallback: `${this.config.publicUrl}/sms/status` }),
    });
    return message.sid;
  }

  /** Blank the text of a finished message in Twilio's own log, so it cannot be read in the Twilio console. */
  async eraseMessageText(sid) {
    await this.client.messages(sid).update({ body: '' });
  }

  /**
   * Point the Twilio phone number at this server, so nobody has to paste
   * addresses into the Twilio Console (or get them subtly wrong).
   */
  async connectNumber() {
    const { publicUrl, twilio: tw } = this.config;
    const [number] = await this.client.incomingPhoneNumbers.list({ phoneNumber: tw.phone, limit: 1 });
    if (!number) throw new Error(`this Twilio account does not own ${tw.phone}`);
    await this.client.incomingPhoneNumbers(number.sid).update({
      voiceUrl: `${publicUrl}/voice`,
      voiceMethod: 'POST',
      smsUrl: `${publicUrl}/sms`,
      smsMethod: 'POST',
    });
  }

  /** Ring a phone and read a short message aloud, twice. Used to reach family when texting is off. */
  async speakTo(to, message) {
    const response = new twilio.twiml.VoiceResponse();
    response.pause({ length: 1 });
    response.say(message);
    response.pause({ length: 1 });
    response.say(`I will say that once more. ${message}`);
    const call = await this.client.calls.create({ to, from: this.config.twilio.phone, twiml: response.toString(), timeout: 45 });
    return call.sid;
  }

  /** Ring a phone; when it is answered Twilio fetches /voice and the conversation starts. */
  async startCall(to, purpose, attempt = 1) {
    const { publicUrl, twilio: tw, maxCallMinutes } = this.config;
    const query = `purpose=${encodeURIComponent(purpose)}&attempt=${attempt}`;
    const call = await this.client.calls.create({
      to,
      from: tw.phone,
      url: `${publicUrl}/voice?${query}`,
      statusCallback: `${publicUrl}/voice/status?${query}`,
      statusCallbackEvent: ['completed'],
      timeout: 45, // seconds of ringing: give her time to get to the phone
      timeLimit: Math.round((maxCallMinutes + 5) * 60), // hard stop, a little after the gentle wrap-up
    });
    return call.sid;
  }

  /** True when a webhook really came from Twilio (it signs every request with the auth token). */
  validateWebhook(signature, url, params) {
    return twilio.validateRequest(this.config.twilio.authToken, signature ?? '', url, params ?? {});
  }
}
