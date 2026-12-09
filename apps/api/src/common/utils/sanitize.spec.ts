import { describe, expect, it } from 'vitest';
import { cleanHtml } from './sanitize.js';

describe('cleanHtml', () => {
  it('removes scripts and event handlers', () => {
    const out = cleanHtml('<p onclick="x()">Hi<script>alert(1)</script></p><img src="javascript:alert(1)">');
    expect(out).not.toMatch(/script|onclick|javascript/);
    expect(out).toContain('<p>Hi</p>');
  });
  it('keeps safe formatting and images', () => {
    expect(cleanHtml('<h2>T</h2><img src="https://x.com/a.png" alt="a">')).toBe('<h2>T</h2><img src="https://x.com/a.png" alt="a" />');
  });
});
