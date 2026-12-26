// One conversational turn: send the history to Claude, stream the words back,
// and carry out any tools it uses (saving a note, alerting family, ending a call).

import Anthropic from '@anthropic-ai/sdk';
import { buildMessages, personaPrompt, situationPrompt } from './persona.js';

const MAX_TOOL_ROUNDS = 4;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

const TOOLS = {
  remember: {
    name: 'remember',
    description:
      'Save a short note about her to keep for future conversations: the people in her life, favourite verses and hymns, her church, her history, what cheers or upsets her. One fact per note, written so it makes sense on its own later.',
    input_schema: {
      type: 'object',
      properties: { note: { type: 'string', description: 'The fact to remember, in one sentence.' } },
      required: ['note'],
      additionalProperties: false,
    },
  },
  alert_family: {
    name: 'alert_family',
    description:
      'Send a message to her family member (a text, or a phone call that reads it aloud). Use "emergency" when she may need help right now, and "concern" for anything they should check on soon (a fall, illness, confusion, hopelessness, a possible scam, running out of medicine).',
    input_schema: {
      type: 'object',
      properties: {
        urgency: { type: 'string', enum: ['emergency', 'concern'] },
        message: {
          type: 'string',
          description: 'Only what they need in order to help, in one or two plain sentences. Leave out everything else she has told you.',
        },
      },
      required: ['urgency', 'message'],
      additionalProperties: false,
    },
  },
  end_call: {
    name: 'end_call',
    description:
      'Hang up the phone call. Use only after she has said goodbye and you have said goodbye in this same turn.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
};

function toolsFor(channel) {
  const names = channel === 'call' ? ['remember', 'alert_family', 'end_call'] : ['remember', 'alert_family'];
  // The requests are streamed, so tool input streams too; inputs are validated below before use.
  return names.map((n) => ({ ...TOOLS[n], eager_input_streaming: true }));
}

/** The stream no longer guarantees schema-valid input, so check it by hand. */
function validateInput(name, input) {
  if (!input || typeof input !== 'object') return false;
  if (name === 'remember') return typeof input.note === 'string' && input.note.trim().length > 0;
  if (name === 'alert_family') {
    return ['emergency', 'concern'].includes(input.urgency) && typeof input.message === 'string' && input.message.trim().length > 0;
  }
  return name === 'end_call';
}

export class Brain {
  /**
   * @param {object} deps
   * @param {object} deps.config
   * @param {import('./store.js').Store} deps.store
   * @param {(alert: {urgency: string, message: string}) => Promise<void>} deps.alertFamily
   * @param {Anthropic} [deps.anthropic]
   * @param {(...args: any[]) => void} [deps.log]
   */
  constructor({ config, store, alertFamily, anthropic, log = console.log }) {
    this.config = config;
    this.store = store;
    this.alertFamily = alertFamily;
    this.anthropic = anthropic ?? new Anthropic();
    this.log = log;
    this.persona = personaPrompt(config);
  }

  /**
   * Produce the companion's next turn from the stored conversation.
   *
   * @param {object} opts
   * @param {'text'|'call'} opts.channel
   * @param {string} [opts.event]  scheduler instruction (e.g. "time for the morning check-in")
   * @param {(delta: string) => void} [opts.onText]  called with each piece of text as it arrives
   * @param {AbortSignal} [opts.signal]  abort when she starts talking over the reply
   * @returns {Promise<{text: string, endCall: boolean, aborted: boolean}>}
   */
  async respond({ channel, event, onText, signal }) {
    const { config, store } = this;
    const model = channel === 'call' ? config.voiceModel : config.model;
    const tools = toolsFor(channel);
    const system = [
      { type: 'text', text: this.persona, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: situationPrompt(config, store, channel) },
    ];
    const messages = buildMessages(config, store, { event });

    let text = '';
    let endCall = false;
    let jsonRetries = 0;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      if (signal?.aborted) return { text, endCall: false, aborted: true };

      const params = {
        model,
        max_tokens: 4000,
        // A chat between friends: keep the model quick on its feet.
        output_config: { effort: 'low' },
        system,
        tools,
        messages,
      };
      // If a safety classifier declines a turn, let the API retry it on the
      // recommended fallback model instead of leaving her without a reply.
      // (Haiku models have no server-side fallback.)
      if (!model.includes('haiku')) {
        params.betas = [FALLBACK_BETA];
        params.fallbacks = 'default';
      }

      const stream = this.anthropic.beta.messages.stream(params, { signal });
      let roundText = '';
      stream.on('text', (delta) => {
        if (signal?.aborted) return;
        // Words spoken after a tool call continue the same turn: keep them from running together.
        if (!roundText && text && !/\s$/.test(text) && !/^\s/.test(delta)) delta = ` ${delta}`;
        roundText += delta;
        onText?.(delta);
      });

      let message;
      try {
        message = await stream.finalMessage();
      } catch (err) {
        if (signal?.aborted) return { text: text + roundText, endCall: false, aborted: true };
        // A dropped connection or unparseable tool input is worth one more try,
        // but only if nothing has been said yet (otherwise she would hear it twice).
        if (!(err instanceof Anthropic.APIError) && !roundText && jsonRetries++ < 2) {
          round--;
          continue;
        }
        throw err;
      }
      text += roundText;

      if (message.stop_reason === 'refusal') {
        this.log(`[brain] model declined a turn (${message.stop_details?.category ?? 'no category'})`);
        break;
      }
      // Tools run only on a clean tool_use stop; any other stop can leave a call cut off mid-input.
      if (message.stop_reason !== 'tool_use') break;

      const toolUses = message.content.filter((b) => b.type === 'tool_use');
      messages.push({ role: 'assistant', content: message.content });
      const results = [];
      for (const use of toolUses) {
        results.push({ type: 'tool_result', tool_use_id: use.id, ...(await this.#runTool(use, channel)) });
        if (use.name === 'end_call' && validateInput(use.name, use.input)) endCall = true;
      }
      messages.push({ role: 'user', content: results });

      // After a goodbye there is nothing more to say.
      if (endCall && text.trim()) break;
    }

    return { text: text.trim(), endCall, aborted: false };
  }

  async #runTool(use, channel) {
    if (!validateInput(use.name, use.input)) {
      return { is_error: true, content: JSON.stringify({ INVALID_JSON: JSON.stringify(use.input) }) };
    }
    try {
      switch (use.name) {
        case 'remember':
          this.store.addNote(use.input.note);
          this.log('[note] saved');
          return { content: 'Saved.' };
        case 'alert_family':
          await this.alertFamily({ urgency: use.input.urgency, message: use.input.message });
          return {
            content: this.config.texting
              ? `${this.config.family.name} has been sent a text message.`
              : `${this.config.family.name} is being phoned with your message.`,
          };
        case 'end_call':
          if (channel !== 'call') return { is_error: true, content: 'There is no call to end.' };
          return { content: 'The call will end once your goodbye has been spoken.' };
        default:
          return { is_error: true, content: `Unknown tool: ${use.name}` };
      }
    } catch (err) {
      this.log(`[brain] tool ${use.name} failed: ${err.message}`);
      if (use.name === 'alert_family') {
        return {
          is_error: true,
          content: `The message to ${this.config.family.name} could NOT be sent. Tell her to phone ${this.config.family.name} herself, or 911 if it is an emergency.`,
        };
      }
      return { is_error: true, content: 'That did not work.' };
    }
  }
}
