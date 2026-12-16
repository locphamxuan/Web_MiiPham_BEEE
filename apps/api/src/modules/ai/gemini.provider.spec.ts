import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { GeminiProvider } from './gemini.provider.js';
import { AiRefusedError } from './ai-provider.js';

const schema = z.object({ caption: z.string().describe('Nội dung'), hashtags: z.array(z.string()) });

function providerWith(response: object) {
  const generateContent = vi.fn().mockResolvedValue({ text: undefined, ...response });
  class TestProvider extends GeminiProvider {
    protected override get sdk() {
      return { models: { generateContent } } as never;
    }
  }
  return { provider: new TestProvider(), generateContent };
}

const req = { system: 'sys', prompt: 'viết caption', schema };

describe('GeminiProvider', () => {
  it('sends a JSON-schema request and returns validated data with usage', async () => {
    const { provider, generateContent } = providerWith({
      text: JSON.stringify({ caption: 'Xin chào', hashtags: ['myphamsi'] }),
      modelVersion: 'gemini-test',
      usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 34 },
      candidates: [{ finishReason: 'STOP' }],
    });
    const res = await provider.generateStructured(req);
    expect(res).toEqual({ data: { caption: 'Xin chào', hashtags: ['myphamsi'] }, provider: 'gemini', model: 'gemini-test', tokensIn: 12, tokensOut: 34 });
    const call = generateContent.mock.calls[0]![0];
    expect(call.config.systemInstruction).toBe('sys');
    expect(call.config.responseMimeType).toBe('application/json');
    expect(call.config.responseJsonSchema).not.toHaveProperty('$schema');
    expect(call.config.responseJsonSchema.properties.caption.description).toBe('Nội dung');
  });

  it('maps a blocked prompt to AiRefusedError', async () => {
    const { provider } = providerWith({ promptFeedback: { blockReason: 'SAFETY' } });
    await expect(provider.generateStructured(req)).rejects.toBeInstanceOf(AiRefusedError);
  });

  it('maps a safety finish reason to AiRefusedError', async () => {
    const { provider } = providerWith({ candidates: [{ finishReason: 'SAFETY' }] });
    await expect(provider.generateStructured(req)).rejects.toBeInstanceOf(AiRefusedError);
  });

  it('rejects output that does not match the schema', async () => {
    const { provider } = providerWith({ text: JSON.stringify({ caption: 1 }), candidates: [{ finishReason: 'STOP' }] });
    await expect(provider.generateStructured(req)).rejects.toThrow(/schema/);
  });
});
