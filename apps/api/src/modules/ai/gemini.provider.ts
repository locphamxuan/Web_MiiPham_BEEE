import { Injectable, Logger } from '@nestjs/common';
import { GoogleGenAI, type GenerateContentResponse } from '@google/genai';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { AiProvider, AiRefusedError, AiStructuredRequest, AiStructuredResult } from './ai-provider.js';

const BLOCKED_FINISH_REASONS = new Set(['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII']);

/** Google Gemini (has a free tier – note: free-tier prompts may be used by Google to improve its products). */
@Injectable()
export class GeminiProvider extends AiProvider {
  readonly name = 'gemini';
  private readonly logger = new Logger(GeminiProvider.name);
  private client?: Pick<GoogleGenAI, 'models'>;

  isConfigured() {
    return env().NODE_ENV !== 'test' && !!env().GEMINI_API_KEY;
  }

  protected get sdk(): Pick<GoogleGenAI, 'models'> {
    this.client ??= new GoogleGenAI({ apiKey: env().GEMINI_API_KEY });
    return this.client;
  }

  async generateStructured<T>(req: AiStructuredRequest<T>): Promise<AiStructuredResult<T>> {
    const model = env().GEMINI_MODEL;
    const { $schema: _ignored, ...jsonSchema } = z.toJSONSchema(req.schema) as Record<string, unknown>;
    const response = await this.sdk.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
      config: {
        systemInstruction: req.system,
        responseMimeType: 'application/json',
        responseJsonSchema: jsonSchema,
        maxOutputTokens: req.maxTokens ?? 16000,
      },
    });
    return { data: this.parse(response, req.schema), provider: this.name, model: response.modelVersion ?? model, ...this.usage(response) };
  }

  private parse<T>(response: GenerateContentResponse, schema: z.ZodType<T>): T {
    const blockReason = response.promptFeedback?.blockReason;
    const finishReason = response.candidates?.[0]?.finishReason;
    if (blockReason || (finishReason && BLOCKED_FINISH_REASONS.has(finishReason))) {
      this.logger.warn({ blockReason, finishReason }, 'AI refused');
      throw new AiRefusedError(String(blockReason ?? finishReason));
    }
    const text = response.text;
    if (!text) throw new Error(`AI returned no content (finishReason=${finishReason})`);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`AI output is not valid JSON (finishReason=${finishReason})`);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new Error(`AI output does not match the schema: ${parsed.error.message.slice(0, 300)}`);
    return parsed.data;
  }

  private usage(response: GenerateContentResponse) {
    return { tokensIn: response.usageMetadata?.promptTokenCount, tokensOut: response.usageMetadata?.candidatesTokenCount };
  }
}
