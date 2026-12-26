# Setting up Twilio

Twilio is the phone company for the companion: it owns the phone number and places and answers the calls. There are four things to do. They take about ten minutes, plus a wait of up to two days for Twilio to check your identity.

Twilio asks for two different kinds of paperwork, and only one is needed:

- **Primary Compliance Profile: needed.** This is Twilio confirming who you are. Phone calls to US numbers can be blocked without an approved one. It is step 1 below.
- **A2P 10DLC registration ("brand", "campaign"): not needed.** That is only for text messages. If Twilio prompts you for it, skip it. The companion works entirely by phone call until you choose to add texting.

Twilio moves its menus around. Where a label below doesn't match what you see, use the **Search** box at the top of the left menu.

## 1. Create your Primary Compliance Profile

Twilio prompts for this on the Console home page ("Create a Primary Compliance Profile").

1. Choose the **Individual** type if it is offered: you are setting this up for your family, not for a company.
2. Give your email, phone number, legal name, date of birth and home address. The name must match your government-issued ID.
3. Submit it. Twilio says approval usually comes within two days.

You can carry on with the steps below while it is being reviewed. If calls fail with Twilio error **32005** or **10005**, the profile is not approved yet.

## 2. Buy a phone number

1. On the Console home page click **Buy a number**.
2. Choose United States and make sure **Voice** is ticked. Search by her area code if you can; a local-looking number is more likely to be answered.
3. Buy it. Local numbers cost about a dollar or two a month.

This number is your `TWILIO_PHONE_NUMBER`. Save it in her phone, and in yours, under the companion's name.

The account has to be paid up, not on the free trial: a trial account can only ring numbers you have verified by hand. If you added a card and a balance when you signed up, you are already there.

## 3. Switch on the feature that phone calls use

1. In the left menu open **Communications → Voice → Settings**, then the **Privacy & Security** tab (on older accounts, **General**).
2. Turn on **Predictive and Generative AI/ML Features Addendum**.
3. Click **Save**.

This lets the companion turn her speech into text and its own words into a voice. If you skip it, every call fails with Twilio error **95250**.

## 4. Copy two values

On the Console home page, in the box named after your account:

- **Account SID** (starts with `AC`) → `TWILIO_ACCOUNT_SID`
- Click **API keys & auth tokens** underneath and reveal the **Auth Token** → `TWILIO_AUTH_TOKEN`

Treat the Auth Token like a password. It goes in your host's settings or your `.env` file and nowhere else.

**That is everything in Twilio.** Give those two values and the phone number to the companion (README, "Somewhere for it to run"). When it starts, it points the number at itself and says so in its log:

```
Connected +15550001111 to https://... Calls to that number now reach Henry.
```

## If something isn't working

| What you see | Likely cause |
|---|---|
| Log says "Could not connect the Twilio number automatically" | The Account SID or Auth Token is mistyped, or `TWILIO_PHONE_NUMBER` isn't a number this account owns |
| A call connects, then drops straight away | Error 95250: the AI addendum (step 3) is not switched on. See **Monitor → Logs → Errors** in Twilio |
| Calls fail with error 32005 or 10005 | The Primary Compliance Profile (step 1) is missing or still being reviewed |
| A call connects with silence or the wrong voice | `TTS_VOICE` is misspelled or belongs to a different `TTS_PROVIDER` |
| Her phone never rings | The account is still on the free trial, or `MOM_PHONE` is wrong. See **Monitor → Logs → Calls** |
| Log says "rejected an unsigned request" | `PUBLIC_URL` was set by hand and doesn't match the server's real address. Remove it on Render, Railway or `npm run local` |

## Protect yourself from a surprise bill

- In **Billing**, leave auto-recharge off, or set it to a small amount.
- The companion limits itself: one call at a time, a gentle wrap-up after `MAX_CALL_MINUTES`, and a hang-up when the line goes silent.

## Choosing the voice

The companion speaks with a British man's voice. To try another, change `TTS_VOICE` (and `TTS_PROVIDER` if the voice is from a different company), restart, and call the number.

| `TTS_PROVIDER` | `TTS_VOICE` |
|---|---|
| `Google` | `en-GB-Chirp3-HD-Charon` (the default), `en-GB-Chirp3-HD-Fenrir`, `en-GB-Chirp3-HD-Orus`, `en-GB-Chirp3-HD-Puck` |
| `Amazon` | `Arthur-Neural`, `Brian-Neural` |
| `ElevenLabs` | a voice ID copied from the ElevenLabs voice library |

Twilio's [text-to-speech voices page](https://www.twilio.com/docs/voice/twiml/say/text-speech) lists every voice; look for English (UK), male. Keep `TTS_LANGUAGE=en-GB` for a British voice. `LISTEN_LANGUAGE` is the accent *she* speaks with, so leave it at `en-US` if she is American.

## Adding texting later (optional)

Skip this unless you want the companion to text her as well as ring her.

US mobile carriers block texts from unregistered numbers, so texting needs a one-time registration called **A2P 10DLC**. As an individual you register as a **Sole Proprietor**:

1. Make sure the number has **SMS** as well as Voice.
2. Under **Communications → Messaging**, find **Regulatory Compliance → A2P 10DLC** (Twilio also offers this right after you buy a number).
3. **Register a brand** and choose **Sole Proprietor**. This is for individuals without a business tax ID. You give your name, address, email, and a mobile number, which Twilio verifies with a texted code.
4. **Register a campaign.** Describe it truthfully. For example:
   - *Description:* "Personal companion messages to one family member, my mother, who has agreed to receive them: daily check-ins and conversation."
   - *Sample messages:* "Good morning, Ruth. It's Henry, thinking of you. How are you feeling today?" and "Hello Ruth, it's Henry. I tried to call you just now. No need to worry!"
   - *How she agreed:* "She gave consent in person. She can reply STOP at any time."
5. Attach your phone number to the campaign.
6. When it is approved, set `TEXTING=on` and restart. You can then use `text` in `CHECKINS`.

What to expect: Twilio's site lists a one-time brand fee of about $4, a one-time campaign review fee of about $15, and about $2 a month (check the amounts shown when you register). Review takes from a few days to a few weeks.

With texting on, she can text the number and get a written reply, a missed call is followed by a short text, and safety alerts reach you as texts instead of calls.
