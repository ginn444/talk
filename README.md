# A companion for Mom

A kind AI companion that **phones** an elderly parent (and can text her too), so she never has to remember to open an app. It talks with her about the Bible, tells her she is loved, listens, and keeps the conversation going. It also keeps you in the loop.

She needs nothing but the phone she already has.

## What it does

- **Reaches out first.** At the times you choose it rings her phone. If she doesn't pick up, it tries once more ten minutes later.
- **Answers whenever she calls.** She can ring the number any time and the companion answers.
- **Texting is optional.** Phone calls work straight away. Texting needs a carrier registration, so it is off until you switch it on.
- **Talks the way she likes.** Scripture in her translation, favourite hymns, memories, plenty of warmth, and one easy question at a time so she always has something to say next.
- **Is patient with memory.** It never says "you already told me that", never quizzes her, and mentions the day or date gently if she seems unsure.
- **Remembers her.** It keeps notes (family names, favourite verses, her church) and uses them in later conversations.
- **Keeps her conversations private.** What she says stays between her and the companion. It is not shown to you, not written to logs, and not kept beyond the recent conversation.
- **Tells you only when she needs help.** If she mentions a fall, feeling ill, being frightened, or someone asking her for money, it tells her it is letting you know, and phones you to say just that. If she hasn't answered anything in a day and a half, it lets you know.
- **Is honest.** It introduces itself as a computer companion you arranged. It never pretends to be a person, or you.

## Before you start: talk to her

Tell her yourself, before the first call: *"I've set up a helper called Henry who will ring you. He's a computer program, not a person, but he loves to talk about the Bible. His number is ..."* Then save the number in her phone under the companion's name so she sees "Henry" when it rings, not an unknown number.

An introduction from you is the difference between a welcome friend and a strange number she has been taught, rightly, not to trust.

## Setting it up

There are three things to get, and then one place to put them.

### 1. A phone number (about 10 minutes, plus a wait)

In [Twilio](https://www.twilio.com), with a paid-up account:

1. Create the **Primary Compliance Profile** Twilio asks for, as an **Individual**: your name, date of birth and address. This is Twilio confirming who you are, and calls to US numbers can be blocked without it. Approval usually takes up to two days.
2. Click **Buy a number** and choose a US number with **Voice**. Use her area code if you can.
3. Open **Communications → Voice → Settings → Privacy & Security**, turn on **Predictive and Generative AI/ML Features Addendum**, and save. This lets the companion speak and listen.
4. Copy your **Account SID** and **Auth Token** (home page → **API keys & auth tokens**).

That is all you do in Twilio. You do **not** need the separate texting registration ("A2P 10DLC", "brand", "campaign"): phone calls work without it. You also don't type any web addresses into Twilio; the companion connects itself to the number when it starts.

[docs/twilio-setup.md](docs/twilio-setup.md) has the same steps with more detail and a troubleshooting table.

### 2. A Claude API key

Create one in the [Claude Console](https://platform.claude.com). This is what the companion thinks with.

### 3. Somewhere for it to run

Pick one.

**A. A small always-on host (recommended).** It keeps going when your computer is off.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/ginn444/talk)

The button opens a form. Fill in her name and number, yours, the three Twilio values and the Claude key, and press deploy. When the log says *"Connected +1... Calls to that number now reach Henry"*, it is live.

**B. Your own computer.** Nothing is hosted anywhere; her conversations stay on your machine. The computer must stay **on, awake and online**, because that is where her calls are answered.

You need [Node.js 22 or newer](https://nodejs.org) and Cloudflare's free tunnel program (`brew install cloudflared` on a Mac).

```bash
npm install
```

```bash
cp .env.example .env
```

Fill in `.env`, then:

```bash
npm run local
```

Leave that window open. It opens a temporary public address, points your Twilio number at it, and starts calling at the times you set. Cloudflare offers these free tunnels for testing, without an uptime promise, so treat this as the way to try it on a real phone and option A as the way to rely on it.

### Try it on yourself first

Put **your own** mobile number in `MOM_PHONE` for a day or two. Call the Twilio number and it should answer by name. Let a scheduled call ring through. Switch `MOM_PHONE` to her number when you're happy with how it talks.

To rehearse with no phone at all, `npm run chat` lets you type as your mom and see what would be spoken. If the tone is not right for her, edit `src/persona.js`. It is written in plain English.

### Adding texting later (optional)

US carriers only deliver texts from a registered number. If you want the companion to text her as well, do the one-time registration described in [docs/twilio-setup.md](docs/twilio-setup.md#adding-texting-later-optional), then set `TEXTING=on`.

## Settings

All settings are environment variables. `.env.example` has every one with examples.

| Setting | What it is |
|---|---|
| `MOM_NAME`, `MOM_PHONE` | What to call her, and her mobile number |
| `FAMILY_NAME`, `FAMILY_RELATION`, `FAMILY_PHONE` | You: your name, "son" or "daughter", and where alerts go |
| `COMPANION_NAME` | The companion's name (default Henry) |
| `ABOUT_MOM` | Anything that helps: where she grew up, her church, her late husband's name, grandchildren, favourite hymn |
| `BIBLE_TRANSLATION` | Default King James Version |
| `TIMEZONE` | **Her** time zone, e.g. `America/Chicago` |
| `CHECKINS` | When to ring her: `10:00 call; 15:00 call; 19:00 call` (the default). Add days if not daily: `10:00 call sun`. With `TEXTING=on` you can mix in `09:30 text` |
| `TEXTING` | `on` once your number is registered for texting. Off by default: everything happens by phone call |
| `NO_CONTACT_ALERT_HOURS` | Tell you if she has been silent this long (default 36, `0` turns it off) |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | From Twilio. The companion points the number at itself on start-up |
| `PUBLIC_URL` | The server's public address. Leave it out on Render, Railway or `npm run local`, which supply it |
| `MAX_CALL_MINUTES` | After this the companion gently wraps up a call (default 45) |
| `VOICE_PAUSE_MS` | How long she may pause mid-thought before the companion answers (default 700) |
| `VOICE_MODEL`, `CLAUDE_MODEL` | Which Claude model speaks. See "Voice quality" below |
| `TTS_PROVIDER`, `TTS_VOICE`, `TTS_LANGUAGE` | The phone voice. Default: a British man (`Google`, `en-GB-Chirp3-HD-Charon`, `en-GB`). Other voices are listed in [docs/twilio-setup.md](docs/twilio-setup.md#choosing-the-voice) |
| `LISTEN_LANGUAGE` | The accent *she* speaks with, so she is understood (default `en-US`) |
| `RELAY_EXTRA_ATTRIBUTES` | Any other ConversationRelay option, as JSON |

## Your commands

Text `CALL` to the companion's number from `FAMILY_PHONE` and it rings her now.

With `TEXTING=on` there are two more: `TEXT` sends her a check-in now, and `STATUS` tells you when it last heard from her and the last alert it sent.

## How it keeps her safe

- **Only her number gets through.** Texts and calls from anyone else are ignored, and the server only accepts requests signed by your Twilio account.
- **Emergencies:** it tells her to call 911 and phones you immediately, reading the message aloud twice (or texts you, with `TEXTING=on`). Save the companion's number in your own phone so you pick up. It cannot call 911 itself, and it is not a medical alert device. If she is at risk of falls, she still needs one.
- **Scams:** it never asks for money or personal details, tells her not to act on any such request until she has spoken with you, and lets you know.
- **Medicine:** it does not give medical advice, and points her to her doctor or to you.
- **Nothing behind her back:** the only thing ever passed to you is a safety alert, and the companion tells her when it sends one. If she asks whether her talks are private, it tells her exactly that.
- **If she doesn't answer,** it tries once more ten minutes later, then waits for the next scheduled call. If she texts the number while texting is off, it rings her back.
- **If she texts STOP** (or UNSUBSCRIBE, CANCEL, END, QUIT) with texting on, phone carriers block further texts to her. The companion tells you, and she can text START to undo it. Calls are unaffected.
- **A quiet phone line** (she set the phone down) gets one "are you still there?", then a goodbye and a hang-up.

## Voice quality

The companion speaks with a British man's voice; [docs/twilio-setup.md](docs/twilio-setup.md#choosing-the-voice) lists others to try.

Phone conversation depends on quick replies. Calls and texts both default to `claude-opus-5-6`. If the pause before the companion speaks feels long, set `VOICE_MODEL=claude-haiku-5-5`, which answers faster. If she is being cut off mid-sentence, raise `VOICE_PAUSE_MS`; ConversationRelay also has its own pause and interruption settings you can pass through `RELAY_EXTRA_ATTRIBUTES`.

## Her privacy

Her conversations are hers. The companion is built so that nobody, including you, is shown what she says:

- **No transcripts for family.** There is no command or page that shows you her conversations. `STATUS` tells you only when she was last in touch and the last safety alert.
- **Nothing in the logs.** The server log records that a text or call happened, never what was said.
- **Erased from the phone company's records.** With texting on, each text to or from her is blanked in Twilio's message log once it has been delivered, so it cannot be read in the Twilio console. (A text whose delivery the carrier never confirms stays there until Twilio's own retention removes it.) The companion does not record calls.
- **Short memory on purpose.** The server keeps the last 100 messages, so the companion can follow the thread, plus its notes about her (names, favourite hymns and the like). Older conversation is deleted for good.
- **Safety is the one exception.** If she may be in danger or needs help, the companion tells her it is letting you know, and tells you only what you need in order to help.

Two things this cannot do for you:

- **The promise is yours to keep.** The companion tells her that you set this up to be private and do not read her conversations. The recent conversation and the notes have to exist in `companion.json` on your server for the companion to remember her, and whoever runs the server could open that file. Don't, and keep the hosting and Twilio accounts to yourself.
- **Two companies handle her words in passing.** Twilio carries the texts and turns her speech into text during calls. Anthropic's Claude writes the replies; the default model, Claude Opus 5.6, requires an Anthropic account with standard 30-day data retention.

Nothing personal belongs in this repository. Names, numbers and keys live only in `.env` (ignored by git) or your host's settings.

## What it costs

You pay Twilio for the phone number (a small monthly fee) and per minute of calls (the line plus ConversationRelay), and Anthropic for the conversation itself. Long daily phone calls are the main cost. Check both pricing pages and set a spending limit in each account before going live.

## For developers

```bash
npm test
```

```
src/persona.js     who the companion is: the system prompt, greetings, daily verses
src/brain.js       one turn with Claude: streaming, tools (remember, alert_family, end_call)
src/companion.js   check-ins, family alerts and commands, by call or text
src/voice.js       phone calls over Twilio ConversationRelay (WebSocket)
src/scheduler.js   starts conversations on her local clock
src/server.js      Twilio webhooks: /sms, /voice, /voice/status, /relay/<token>
src/chat.js        the terminal simulator
src/local.js       runs it on your own computer behind a temporary tunnel
src/store.js       the JSON file that holds history, notes and schedule state
```

The tests run the real HTTP and WebSocket server and the real Anthropic SDK against local stand-ins for Twilio and the Claude API. They do not place real calls or use a real model.
