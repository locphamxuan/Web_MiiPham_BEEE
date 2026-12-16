import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { env } from '../../config/env.js';
import { AiProvider, AiRefusedError, AiStructuredRequest, AiStructuredResult } from './ai-provider.js';

@Injectable()
export class AnthropicProvider extends AiProvider {
  readonly name = 'anthropic';
  private readonly logger = new Logger(AnthropicProvider.name);
  private client?: Anthropic;

  /** Credentials: ANTHROPIC_API_KEY, or an `ant auth login` profile picked up by the zero-arg client. */
  isConfigured() {
    return env().NODE_ENV !== 'test';
  }

  private get sdk() {
    this.client ??= env().ANTHROPIC_API_KEY ? new Anthropic({ apiKey: env().ANTHROPIC_API_KEY }) : new Anthropic();
    return this.client;
  }

  async generateStructured<T>(req: AiStructuredRequest<T>): Promise<AiStructuredResult<T>> {
    const model = env().ANTHROPIC_MODEL;
    const response = await this.sdk.beta.messages.parse({
      model,
      max_tokens: req.maxTokens ?? 16000,
      // Server-side fallback: if the primary model declines, the API re-runs the request on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: req.system,
      messages: [{ role: 'user', content: req.prompt }],
      output_config: { effort: 'medium', format: zodOutputFormat(req.schema as never) },
    });
    if (response.stop_reason === 'refusal') {
      this.logger.warn({ category: response.stop_details?.category }, 'AI refused');
      throw new AiRefusedError(response.stop_details?.category ?? null);
    }
    if (response.parsed_output == null) throw new Error(`AI output could not be parsed (stop_reason=${response.stop_reason})`);
    return {
      data: response.parsed_output as T,
      provider: this.name,
      model: response.model,
      tokensIn: response.usage.input_tokens,
      tokensOut: response.usage.output_tokens,
    };
  }
}
