// The only interface the rest of the server knows about. To switch LLM
// providers, implement LlmProvider in a new file and change createProvider().
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatOptions {
  /** ask for structured output matching this JSON schema (if the model supports it) */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  signal?: AbortSignal;
  temperature?: number;
  maxTokens?: number;
}

export type LlmErrorCode =
  'no-key' | 'auth' | 'credits' | 'rate' | 'timeout' | 'unsupported' | 'upstream' | 'invalid';

export class LlmError extends Error {
  constructor(
    public readonly code: LlmErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  /** streams text deltas of the assistant message */
  stream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<string>;
  /** returns the whole assistant message */
  complete(messages: ChatMessage[], opts?: ChatOptions): Promise<string>;
}
