import { describe, expect, it } from 'vitest';
import { plainTextDescription, productMetadata } from './product-metadata';

describe('product metadata', () => {
  it('uses stored SEO values when present', () => {
    expect(
      productMetadata({
        title: 'Product',
        description: '# Original',
        seoTitle: 'SEO title',
        seoDescription: 'SEO description',
      }),
    ).toEqual({ title: 'SEO title', description: 'SEO description' });
  });

  it('falls back to title and plain text truncated to 160 characters', () => {
    const description = `# Heading\n\n[Read this](https://example.com) ${'word '.repeat(50)}`;
    expect(
      productMetadata({
        title: 'Fallback title',
        description,
        seoTitle: null,
        seoDescription: null,
      }),
    ).toEqual({
      title: 'Fallback title',
      description: plainTextDescription(description),
    });
    expect(plainTextDescription(description)).toHaveLength(160);
  });
});
