# Setting up Twilio

Twilio is the phone company for the companion: it owns the phone number, carries the texts, and places and answers the calls. This takes about half an hour, plus a wait for texting approval.

Twilio moves its menus around. Where a label below doesn't match what you see, search the Console for the words in **bold**.

## Before you begin

Have the companion running online first (README, Step 3), so that you know its address, for example `https://henry.onrender.com`. That address is your `PUBLIC_URL`.

## 1. Create an account and upgrade it

1. Sign up at [twilio.com](https://www.twilio.com/try-twilio) and verify your own email and mobile number.
2. **Upgrade the account** by adding a payment method and a small balance ($20 is plenty to start).

Don't try to run the companion on the free trial. A trial account can only text and call numbers you have verified by hand, allows a single phone number, and restricts the custom call instructions the companion depends on. Upgrading removes all of that and keeps the same account and credentials.

## 2. Buy a phone number

1. On the Console home page click **Buy a number** (or the **Phone numbers** button at the top right).
2. Country: United States. Tick **Voice** and **SMS**.
3. Search by her area code if you can. A local-looking number is more likely to be answered.
4. Buy it. Local numbers cost about a dollar or two a month.

This number is your `TWILIO_PHONE_NUMBER`. Save it in her phone under the companion's name.

## 3. Switch on the feature that phone calls use

Calls use a Twilio feature called **ConversationRelay**, which turns her speech into text and the companion's words into a voice. It is off until you accept Twilio's AI terms:

1. In the left menu open **Communications → Voice → Settings**, then the **Privacy & Security** tab (on older accounts, **General**).
2. Turn on **Predictive and Generative AI/ML Features Addendum**.
3. Click **Save**.

If you skip this, every call fails with Twilio error **95250**.

## 4. Copy your credentials into the companion

On the Console's home page, in the box named after your account:

- **Account SID** (starts with `AC`) → `TWILIO_ACCOUNT_SID`
- Click **API keys & auth tokens** underneath it and reveal the **Auth Token** → `TWILIO_AUTH_TOKEN`

Enter these, with `TWILIO_PHONE_NUMBER` and `PUBLIC_URL`, in your host's environment settings and restart the companion. Treat the Auth Token like a password.

## 5. Point the number at the companion

1. Click **Phone numbers** at the top right of the home page (or **Communications → Phone Numbers → Active numbers** in the left menu) and click your number.
2. Under **Voice Configuration**, set **A call comes in** to *Webhook*, URL `https://YOUR-ADDRESS/voice`, method *HTTP POST*.
3. Under **Messaging Configuration**, set **A message comes in** to *Webhook*, URL `https://YOUR-ADDRESS/sms`, method *HTTP POST*.
4. Click **Save configuration**.

The address must match `PUBLIC_URL` exactly: same `https://`, same spelling, no extra slash before `/voice`.

**Phone calls now work.** Test them before going further (step 7).

## 6. Register for texting

US mobile carriers block texts from unregistered numbers, so texting needs one more step, called **A2P 10DLC registration**. As an individual you register as a **Sole Proprietor**:

1. Twilio offers to walk you through this right after you buy the number. To come back to it later, look under **Communications → Messaging** for **Regulatory Compliance → A2P 10DLC**.
2. **Register a brand** and choose **Sole Proprietor**. This option is for individuals without a business tax ID (EIN). You give your name, address, email, and a mobile number, which Twilio verifies with a texted code.
3. **Register a campaign.** Describe it truthfully. For example:
   - *Description:* "Personal companion messages to one family member, my mother, who has agreed to receive them: daily check-ins, conversation, and reminders."
   - *Sample messages:* two or three real examples, such as "Good morning, Ruth. It's Henry, thinking of you. How are you feeling today?" and "A little reminder from Sam: time for your morning pills."
   - *How she agreed:* "She gave consent in person. She can reply STOP at any time."
4. Attach your phone number to the campaign.

What to expect:

- **Fees.** Twilio's site lists a one-time brand fee of about $4, a one-time campaign review fee of about $15, and about $2 a month. Check the amounts shown when you register.
- **Limits.** A Sole Proprietor gets one campaign and one phone number, which is all this needs.
- **Waiting.** Review takes from a few days to a few weeks, and a campaign is sometimes sent back for more detail. Answer what they ask and resubmit.

While you wait, run the companion on calls only by setting `CHECKINS` to calls, for example `10:00 call; 15:00 call; 19:00 call`. Add texts once the campaign is approved.

If texts are not arriving and Twilio's message log shows error **30034**, the number is not registered yet.

## 7. Test it on yourself

Put **your own** mobile number in `MOM_PHONE` and a second number (a partner's, or a free second line) in `FAMILY_PHONE`, then:

1. **Call the Twilio number** from the `MOM_PHONE` phone. The companion should answer by name within a couple of seconds.
2. From the `FAMILY_PHONE` phone, **text `CALL`** to the number. Your `MOM_PHONE` phone should ring.
3. Don't answer one call. You should get a "I tried to call you" text (once texting is approved).
4. **Text it** something from the `MOM_PHONE` phone and wait for the reply.

If something fails, look in two places:

| What you see | Where to look | Likely cause |
|---|---|---|
| Server log says "rejected an unsigned request" | your host's logs | `PUBLIC_URL` doesn't exactly match the address typed into Twilio, or the Auth Token is wrong |
| Call connects, then drops straight away | Twilio Console → **Monitor → Logs → Errors** | Error 95250: the AI addendum (step 3) is not accepted |
| Call connects with silence or the wrong voice | Twilio error log | The `TTS_VOICE` name is misspelled or belongs to a different `TTS_PROVIDER` |
| Phone never rings | server log, then Twilio **Monitor → Logs → Calls** | Account still on trial, or the number in `MOM_PHONE` is wrong |
| Texts don't arrive | Twilio **Monitor → Logs → Messaging** | Error 30034: texting registration (step 6) not approved yet |

When you're happy, change `MOM_PHONE` to her number and `FAMILY_PHONE` to yours.

## 8. Protect yourself from a surprise bill

- In **Billing**, leave auto-recharge off, or set it to a small amount.
- Set a **usage trigger** or billing alert so Twilio emails you at, say, $25 in a month.
- The companion already limits itself: one call at a time, a gentle wrap-up after `MAX_CALL_MINUTES`, and a hang-up when the line goes silent.

## Choosing the voice

The companion speaks with a British man's voice. To try another, change `TTS_VOICE` (and `TTS_PROVIDER` if the voice is from a different company), restart, and call the number.

| `TTS_PROVIDER` | `TTS_VOICE` |
|---|---|
| `Google` | `en-GB-Chirp3-HD-Charon` (the default), `en-GB-Chirp3-HD-Fenrir`, `en-GB-Chirp3-HD-Orus`, `en-GB-Chirp3-HD-Puck` |
| `Amazon` | `Arthur-Neural`, `Brian-Neural` |
| `ElevenLabs` | a voice ID copied from the ElevenLabs voice library |

Twilio's [text-to-speech voices page](https://www.twilio.com/docs/voice/twiml/say/text-speech) lists every voice; look for English (UK), male. Keep `TTS_LANGUAGE=en-GB` for a British voice. `LISTEN_LANGUAGE` is the accent *she* speaks with, so leave it at `en-US` if she is American.
