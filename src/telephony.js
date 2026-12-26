// The only file that talks to Twilio's REST API. Everything else goes through
// this small interface, which is what the tests replace with a fake.

import twilio from 'twilio';

export class Telephony {
  constructor(config) {
    this.config = config;
    this.client = twilio(config.twilio.accountSid, config.twilio.authToken);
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

  /** Ring a phone; when it is answered Twilio fetches /voice and the conversation starts. */
  async startCall(to, purpose) {
    const { publicUrl, twilio: tw, maxCallMinutes } = this.config;
    const call = await this.client.calls.create({
      to,
      from: tw.phone,
      url: `${publicUrl}/voice?purpose=${encodeURIComponent(purpose)}`,
      statusCallback: `${publicUrl}/voice/status?purpose=${encodeURIComponent(purpose)}`,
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
