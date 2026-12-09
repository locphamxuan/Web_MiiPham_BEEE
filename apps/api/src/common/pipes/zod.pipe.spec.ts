import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toPatch, ZodPipe } from './zod.pipe.js';

const schema = z.object({ name: z.string(), moq: z.number().default(1), tiers: z.array(z.number()).default([]) });

describe('toPatch', () => {
  it('does not apply defaults to omitted fields', () => {
    expect(toPatch(schema).parse({ name: 'x' })).toEqual({ name: 'x' });
  });
  it('keeps provided values and validation', () => {
    expect(toPatch(schema).parse({ moq: 5 })).toEqual({ moq: 5 });
    expect(() => toPatch(schema).parse({ moq: 'a' })).toThrow();
  });
});

describe('ZodPipe', () => {
  it('returns a VALIDATION_ERROR with issue paths', () => {
    try {
      new ZodPipe(schema).transform({});
      expect.unreachable();
    } catch (e: any) {
      expect(e.getResponse().code).toBe('VALIDATION_ERROR');
      expect(e.getResponse().issues[0].path).toBe('name');
    }
  });
});
