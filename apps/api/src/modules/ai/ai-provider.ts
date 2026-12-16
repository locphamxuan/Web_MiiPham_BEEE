import type { ZodType } from 'zod';

export interface AiStructuredRequest<T> {
  system: string;
  prompt: string;
  schema: ZodType<T>;
  maxTokens?: number;
}

export interface AiStructuredResult<T> {
  data: T;
  provider: string;
  model: string;
  tokensIn?: number;
  tokensOut?: number;
}

/** Provider-neutral contract so the AI vendor can be swapped without touching business logic. */
export abstract class AiProvider {
  abstract readonly name: string;
  abstract isConfigured(): boolean;
  abstract generateStructured<T>(req: AiStructuredRequest<T>): Promise<AiStructuredResult<T>>;
}

export class AiRefusedError extends Error {
  constructor(public readonly category: string | null) {
    super('AI đã từ chối tạo nội dung cho yêu cầu này');
  }
}
