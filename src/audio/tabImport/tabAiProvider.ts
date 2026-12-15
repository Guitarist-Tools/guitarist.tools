import { OPENAI_TAB_MODEL, postTabAi, PROVIDER_NAME, type TabProvider } from './tabAiTransport';

export interface TabSchema {
  type: string;
  description?: string;
  properties?: Readonly<Record<string, TabSchema>>;
  items?: TabSchema;
  required?: readonly string[];
}

// Strict Responses schemas require every key. Absent optional notation uses null.
export function strictSchema(schema: TabSchema, optional = false): Record<string, unknown> {
  const type = schema.type.toLowerCase();
  const result: Record<string, unknown> = { type: optional ? [type, 'null'] : type };
  if (schema.description) result.description = schema.description;
  if (schema.items) result.items = strictSchema(schema.items);
  if (schema.properties) {
    result.additionalProperties = false;
    result.required = Object.keys(schema.properties);
    result.properties = Object.fromEntries(Object.entries(schema.properties).map(([key, value]) =>
      [key, strictSchema(value, !schema.required?.includes(key))],
    ));
  }
  return result;
}

export function buildOpenAiRequest(
  image: string, mimeType: string, prompt: string, schema: TabSchema,
) {
  if (!mimeType.startsWith('image/')) throw new Error('Could not render PDF pages for OpenAI.');
  return {
    model: OPENAI_TAB_MODEL, store: false, stream: true, max_output_tokens: 65536,
    input: [{
      role: 'user',
      content: [
        { type: 'input_text', text: prompt + '\nUse null for absent optional values. Use empty arrays for absent notes or rests.' },
        { type: 'input_image', image_url: 'data:' + mimeType + ';base64,' + image, detail: 'auto' },
      ],
    }],
    text: { format: { type: 'json_schema', name: 'tablature', strict: true, schema: strictSchema(schema) } },
  };
}

interface ProviderEvent {
  type?: string;
  delta?: string;
  response?: { usage?: { input_tokens: number; output_tokens: number } };
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
  }>;
  usageMetadata?: { promptTokenCount: number; candidatesTokenCount: number; thoughtsTokenCount?: number };
  error?: unknown;
}

export type TokenUsage = { input: number; output: number };

interface StreamAccumulator {
  rawText: string;
  bars: number;
  completed: boolean;
  failure: string | undefined;
  usage: TokenUsage;
}

function consumeOpenAiEvent(event: ProviderEvent, state: StreamAccumulator): string {
  switch (event.type) {
    case 'response.output_text.delta':
      return event.delta ?? '';
    case 'response.refusal.delta':
    case 'response.refusal.done':
      state.failure = 'OpenAI declined this transcription.';
      return '';
    case 'response.failed':
    case 'response.incomplete':
    case 'error':
      state.failure = 'OpenAI could not finish this transcription.';
      return '';
    case 'response.completed': {
      const counts = event.response?.usage;
      if (counts) state.usage = { input: counts.input_tokens, output: counts.output_tokens };
      state.completed = true;
      return '';
    }
    default:
      return '';
  }
}

function consumeGeminiEvent(event: ProviderEvent, state: StreamAccumulator): string {
  const candidate = event.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter(p => !p.thought)
    .map(p => p.text ?? '')
    .join('');
  if (candidate?.finishReason === 'STOP') state.completed = true;
  else if (candidate?.finishReason) state.failure = 'Gemini could not finish this transcription.';
  const counts = event.usageMetadata;
  if (counts) {
    state.usage = {
      input: counts.promptTokenCount,
      output: (counts.candidatesTokenCount ?? 0) + (counts.thoughtsTokenCount ?? 0),
    };
  }
  return text;
}

function appendStreamText(
  state: StreamAccumulator,
  text: string,
  progress: (chars: number, bars: number) => void,
) {
  if (!text) return;
  const boundary = state.rawText.slice(-16);
  const deltaBars = ((boundary + text).match(/"notes"\s*:/g)?.length ?? 0)
    - (boundary.match(/"notes"\s*:/g)?.length ?? 0);
  state.bars += deltaBars;
  state.rawText += text;
  progress(state.rawText.length, state.bars);
}

function decodeEventData(
  data: string,
  provider: TabProvider,
  state: StreamAccumulator,
  progress: (chars: number, bars: number) => void,
) {
  if (!data || data === '[DONE]') return;
  try {
    const item = JSON.parse(data) as ProviderEvent | ProviderEvent[];
    const events = Array.isArray(item) ? item : [item];
    for (const event of events) {
      if (event.error) state.failure = 'Provider returned an error.';
      const text = provider === 'openai'
        ? consumeOpenAiEvent(event, state)
        : consumeGeminiEvent(event, state);
      appendStreamText(state, text, progress);
    }
  } catch {
    state.failure = 'Invalid provider response.';
  }
}

function createSseConsumer(
  provider: TabProvider,
  progress: (chars: number, bars: number) => void,
) {
  const state: StreamAccumulator = {
    rawText: '',
    bars: 0,
    completed: false,
    failure: undefined,
    usage: { input: 0, output: 0 },
  };
  let buffer = '';
  let sse = false;
  let eventDataLines: string[] = [];

  const flushEvent = () => {
    if (eventDataLines.length === 0) return;
    decodeEventData(eventDataLines.join('\n').trim(), provider, state, progress);
    eventDataLines = [];
  };

  const processLine = (line: string) => {
    if (line === '') flushEvent();
    else if (line.startsWith('data:')) {
      eventDataLines.push(line.startsWith('data: ') ? line.slice(6) : line.slice(5));
    }
  };

  return {
    onChunk(chunk: string) {
      buffer += chunk;
      if (!sse && /^(?:data:|event:|:)/m.test(buffer)) sse = true;
      if (!sse) return;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) processLine(line);
    },
    finish() {
      if (sse) {
        if (buffer.length > 0) processLine(buffer);
        buffer = '';
        flushEvent();
      } else {
        decodeEventData(buffer.trim(), provider, state, progress);
      }
      return { ...state, sse };
    },
  };
}

export async function streamTabAi(
  provider: TabProvider,
  model: string,
  payload: object,
  progress: (chars: number, bars: number) => void,
  signal?: AbortSignal,
) {
  const consumer = createSseConsumer(provider, progress);
  const status = await postTabAi(provider, model, payload, consumer.onChunk, signal);
  signal?.throwIfAborted();
  const ok = status >= 200 && status < 300;
  const result = ok ? consumer.finish() : { rawText: '', usage: { input: 0, output: 0 }, completed: false, failure: undefined, sse: false };
  if (ok) {
    if (result.failure) throw new Error(result.failure);
    if (!result.completed && (result.sse || provider === 'openai')) {
      throw new Error(PROVIDER_NAME[provider] + ' stream interrupted. Try importing again.');
    }
  }
  return { ok, status, rawText: result.rawText.trim(), usage: result.usage };
}
