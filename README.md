# A companion for Mom

A kind AI companion that reaches out to an elderly parent by **text message and phone call**, so she never has to remember to open an app. It talks with her about the Bible, tells her she is loved, listens, and keeps the conversation going. It also keeps you in the loop.

She needs nothing but the phone she already has.

## What it does

- **Reaches out first.** At the times you choose it texts her or rings her phone. If she doesn't pick up, it sends a short text so she knows who called.
- **Answers whenever she does.** She can text the number or call it any time and the companion answers.
- **Talks the way she likes.** Scripture in her translation, favourite hymns, memories, plenty of warmth, and one easy question at a time so she always has something to say next.
- **Is patient with memory.** It never says "you already told me that", never quizzes her, and mentions the day or date gently if she seems unsure.
- **Remembers her.** It keeps notes (family names, favourite verses, her church) and uses them in later conversations.
- **Sends your reminders word for word.** "Time for your morning pills" goes out exactly as you wrote it.
- **Keeps her conversations private.** What she says stays between her and the companion. It is not shown to you, not written to logs, and not kept beyond the recent conversation.
- **Tells you only when she needs help.** If she mentions a fall, feeling ill, being frightened, or someone asking her for money, it tells her it is letting you know, and texts you just that. If she hasn't answered anything in a day and a half, it texts you.
- **Is honest.** It introduces itself as a computer companion you arranged. It never pretends to be a person, or you.

## Before you start: talk to her

Tell her yourself, before the first message arrives: *"I've set up a helper called Henry who will text and call you. He's a computer program, not a person, but he loves to talk about the Bible. His number is ..."* Then save the number in her phone under the companion's name so she sees "Henry" when it rings, not an unknown number.

An introduction from you is the difference between a welcome friend and a strange number she has been taught, rightly, not to trust.

## Step 1: try it at your computer (10 minutes, no phone involved)

You need [Node.js 22 or newer](https://nodejs.org) and a Claude API key from the [Claude Console](https://platform.claude.com).

```bash
npm install
```

```bash
cp .env.example .env
```

Open `.env` and fill in `MOM_NAME`, `FAMILY_NAME`, `ABOUT_MOM` and `ANTHROPIC_API_KEY`. Then play the part of your mom:

```bash
npm run chat
```

```bash
npm run chat -- --call
```

The first is a text conversation, the second shows what would be spoken on a phone call. Nothing is sent to anyone. Try telling it a verse, repeating yourself, saying you fell, or saying someone called asking for gift cards, and watch what it does (a line in grey shows any text that would go to you).

If the tone is not right for her, edit `src/persona.js`. It is written in plain English.

## Step 2: give it a phone number

The companion uses [Twilio](https://www.twilio.com) for texting and calling. **[docs/twilio-setup.md](docs/twilio-setup.md) walks through it click by click.** In short:

1. Create a Twilio account, upgrade it out of the free trial, and buy a local number with **Voice** and **SMS**.
2. **Calls:** accept Twilio's AI features addendum in the Voice settings. That switches on **ConversationRelay**, the feature that turns her speech into text and the companion's words into a voice.
3. **Texts (US numbers):** carriers require the number to be registered before texts are delivered (*A2P 10DLC*, as a Sole Proprietor). Approval takes days to a few weeks. **Phone calls do not need this**, so you can start with calls only (`CHECKINS=10:00 call; 15:00 call`) and add texts once approved.

## Step 3: put it online

It needs to run all day on a server with a public `https://` address and a small disk that survives restarts (for its memory). Any host that runs a Docker container or a Node app will do: Render, Railway and Fly.io are common choices. A `Dockerfile` is included.

1. Create a web service from this repository.
2. Add a persistent disk mounted at `/data` and set `DATA_DIR=/data`.
3. Enter every setting from `.env.example` as an environment variable on the host. `PUBLIC_URL` is the address the host gives you.
4. Make sure the plan is **always on**. Free plans that go to sleep will miss her check-ins.

Then, in the Twilio Console, open your phone number and set:

| When... | Send to | Method |
|---|---|---|
| A message comes in | `https://YOUR-ADDRESS/sms` | POST |
| A call comes in | `https://YOUR-ADDRESS/voice` | POST |

`PUBLIC_URL` must match the address you typed into Twilio exactly. If the server log says it "rejected an unsigned request", that is the first thing to check.

**Test on yourself first.** Put your own mobile number in `MOM_PHONE` (and a second number in `FAMILY_PHONE`) for a few days. Take its calls, text it, hang up on it. Switch `MOM_PHONE` to her number when you're happy.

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
| `CHECKINS` | When to reach out: `09:30 text; 14:00 call; 19:00 text`. Add days if not daily: `10:00 call sun` |
| `REMINDERS` | `08:00 daily: Time for your morning pills; 13:00 tue,thu: Bible study is at 2:00 today` |
| `NO_CONTACT_ALERT_HOURS` | Text you if she has been silent this long (default 36, `0` turns it off) |
| `MAX_CALL_MINUTES` | After this the companion gently wraps up a call (default 45) |
| `VOICE_PAUSE_MS` | How long she may pause mid-thought before the companion answers (default 700) |
| `VOICE_MODEL`, `CLAUDE_MODEL` | Which Claude model speaks. See "Voice quality" below |
| `TTS_PROVIDER`, `TTS_VOICE`, `TTS_LANGUAGE` | The phone voice. Default: a British man (`Google`, `en-GB-Chirp3-HD-Charon`, `en-GB`). Other voices are listed in [docs/twilio-setup.md](docs/twilio-setup.md#choosing-the-voice) |
| `LISTEN_LANGUAGE` | The accent *she* speaks with, so she is understood (default `en-US`) |
| `RELAY_EXTRA_ATTRIBUTES` | Any other ConversationRelay option, as JSON |

## Your commands

Text these to the companion's number from `FAMILY_PHONE`:

- `CALL` rings her now.
- `TEXT` sends her a check-in now.
- `STATUS` tells you when it last heard from her and the last alert it sent.

## How it keeps her safe

- **Only her number gets through.** Texts and calls from anyone else are ignored, and the server only accepts requests signed by your Twilio account.
- **Emergencies:** it tells her to call 911 and texts you immediately. It cannot call 911 itself, and it is not a medical alert device. If she is at risk of falls, she still needs one.
- **Scams:** it never asks for money or personal details, tells her not to act on any such request until she has spoken with you, and lets you know.
- **Medicine:** it relays your reminders exactly and does not give medical advice.
- **Nothing behind her back:** the only thing ever passed to you is a safety alert, and the companion tells her when it sends one. If she asks whether her talks are private, it tells her exactly that.
- **If the AI is unreachable,** scheduled check-ins and reminders still go out with simple fixed wording.
- **If she texts STOP** (or UNSUBSCRIBE, CANCEL, END, QUIT), phone carriers block further texts to her. The companion tells you, and she can text START to undo it. Calls are unaffected.
- **A quiet phone line** (she set the phone down) gets one "are you still there?", then a goodbye and a hang-up.

## Voice quality

The companion speaks with a British man's voice; [docs/twilio-setup.md](docs/twilio-setup.md#choosing-the-voice) lists others to try.

Phone conversation depends on quick replies. Calls and texts both default to `claude-opus-5-6`. If the pause before the companion speaks feels long, set `VOICE_MODEL=claude-haiku-5-5`, which answers faster. If she is being cut off mid-sentence, raise `VOICE_PAUSE_MS`; ConversationRelay also has its own pause and interruption settings you can pass through `RELAY_EXTRA_ATTRIBUTES`.

## Her privacy

Her conversations are hers. The companion is built so that nobody, including you, is shown what she says:

- **No transcripts for family.** There is no command or page that shows you her conversations. `STATUS` tells you only when she was last in touch and the last safety alert.
- **Nothing in the logs.** The server log records that a text or call happened, never what was said.
- **Erased from the phone company's records.** Each text to or from her is blanked in Twilio's message log once it has been delivered, so it cannot be read in the Twilio console. (A text whose delivery the carrier never confirms stays there until Twilio's own retention removes it.) The companion does not record calls.
- **Short memory on purpose.** The server keeps the last 100 messages, so the companion can follow the thread, plus its notes about her (names, favourite hymns and the like). Older conversation is deleted for good.
- **Safety is the one exception.** If she may be in danger or needs help, the companion tells her it is letting you know, and texts you only what you need in order to help.

Two things this cannot do for you:

- **The promise is yours to keep.** The companion tells her that you set this up to be private and do not read her conversations. The recent conversation and the notes have to exist in `companion.json` on your server for the companion to remember her, and whoever runs the server could open that file. Don't, and keep the hosting and Twilio accounts to yourself.
- **Two companies handle her words in passing.** Twilio carries the texts and turns her speech into text during calls. Anthropic's Claude writes the replies; the default model, Claude Opus 5.6, requires an Anthropic account with standard 30-day data retention.

Nothing personal belongs in this repository. Names, numbers and keys live only in `.env` (ignored by git) or your host's settings.

## What it costs

You pay Twilio for the phone number (a small monthly fee), per text, and per minute of calls (the line plus ConversationRelay), and Anthropic for the conversation itself. Long daily phone calls are the main cost. Check both pricing pages and set a spending limit in each account before going live.

## For developers

```bash
npm test
```

```
src/persona.js     who the companion is: the system prompt, greetings, daily verses
src/brain.js       one turn with Claude: streaming, tools (remember, alert_family, end_call)
src/companion.js   texting, check-ins, reminders, family alerts and commands
src/voice.js       phone calls over Twilio ConversationRelay (WebSocket)
src/scheduler.js   starts conversations on her local clock
src/server.js      Twilio webhooks: /sms, /voice, /voice/status, /relay/<token>
src/chat.js        the terminal simulator
src/store.js       the JSON file that holds history, notes and schedule state
```

The tests run the real HTTP and WebSocket server and the real Anthropic SDK against local stand-ins for Twilio and the Claude API. They do not place real calls or use a real model.
