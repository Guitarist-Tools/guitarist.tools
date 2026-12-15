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

export async function streamTabAi(
  provider: TabProvider,
  model: string,
  payload: object,
  progress: (chars: number, bars: number) => void,
  signal?: AbortSignal,
) {
  let rawText = '';
  let buffer = '';
  let sse = false;
  let completed = false;
  let failure: string | undefined;
  let bars = 0;
  let usage: TokenUsage = { input: 0, output: 0 };
  function consume(event: ProviderEvent) {
    if (event.error) failure = 'Provider returned an error.';
    let text = '';
    if (provider === 'openai') {
      switch (event.type) {
        case 'response.output_text.delta': text = event.delta ?? ''; break;
        case 'response.refusal.delta':
        case 'response.refusal.done': failure = 'OpenAI declined this transcription.'; break;
        case 'response.failed':
        case 'response.incomplete':
        case 'error': failure = 'OpenAI could not finish this transcription.'; break;
        case 'response.completed': {
          const counts = event.response?.usage;
          if (counts) usage = { input: counts.input_tokens, output: counts.output_tokens };
          completed = true;
          break;
        }
      }
    } else {
      const candidate = event.candidates?.[0];
      text = (candidate?.content?.parts ?? []).filter(p => !p.thought).map(p => p.text ?? '').join('');
      if (candidate?.finishReason === 'STOP') completed = true;
      else if (candidate?.finishReason) failure = 'Gemini could not finish this transcription.';
      const counts = event.usageMetadata;
      if (counts) usage = { input: counts.promptTokenCount, output: (counts.candidatesTokenCount ?? 0) + (counts.thoughtsTokenCount ?? 0) };
    }
    if (text) {
      const boundary = rawText.slice(-16);
      bars += ((boundary + text).match(/"notes"\s*:/g)?.length ?? 0) - (boundary.match(/"notes"\s*:/g)?.length ?? 0);
      rawText += text;
      progress(rawText.length, bars);
    }
  }

  function decode(data: string) {
    if (!data || data === '[DONE]') return;
    try {
      const item = JSON.parse(data) as ProviderEvent | ProviderEvent[];
      if (Array.isArray(item)) item.forEach(consume);
      else consume(item);
    } catch {
      failure = 'Invalid provider response.';
    }
  }

  function onChunk(chunk: string) {
    buffer += chunk;
    if (!sse && /^(?:data:|event:|:)/m.test(buffer)) sse = true;
    if (!sse) return;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.startsWith('data:')) decode(line.slice(5).trim());
    }
  }

  const status = await postTabAi(provider, model, payload, onChunk, signal);
  signal?.throwIfAborted();
  if (status >= 200 && status < 300) {
    if (sse) onChunk('\n');
    else decode(buffer.trim());
    if (failure) throw new Error(failure);
    if (!completed && (sse || provider === 'openai')) {
      throw new Error(PROVIDER_NAME[provider] + ' stream interrupted. Try importing again.');
    }
  }
  return { ok: status >= 200 && status < 300, status, rawText: rawText.trim(), usage };
}
