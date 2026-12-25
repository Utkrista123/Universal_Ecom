import { describe, expect, it } from 'vitest';
import { renderProductMarkdown } from './product-markdown';

describe('product Markdown rendering', () => {
  it('renders Markdown links but rejects raw HTML and unsafe link schemes', () => {
    const rendered = renderProductMarkdown(
      [
        '# Heading',
        '[Safe](https://example.com)',
        '[Javascript](javascript:alert(1))',
        '<script>alert("bad")</script>',
        '<img src=x onerror=alert(1)>',
      ].join('\n\n'),
    );

    expect(rendered).toContain('<h1>Heading</h1>');
    expect(rendered).toContain('href="https://example.com"');
    expect(rendered).not.toContain('href="javascript:');
    expect(rendered).not.toContain('<script');
    expect(rendered).not.toContain('<img');
  });
});
