import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { AddToCartForm } from './cart-forms';

describe('AddToCartForm', () => {
  const addButton = (markup: string) => {
    const match = markup.match(
      /<button[^>]*class="mt-4 block rounded-lg[^"]*"[^>]*>[\s\S]*?<\/button>/,
    );
    if (!match) throw new Error('Add to cart button missing.');
    return match[0];
  };

  it('enables an in-stock selected variant and submits its variantId', () => {
    const markup = renderToStaticMarkup(
      createElement(AddToCartForm, {
        variantId: 'variant-red-large',
        disabled: false,
      }),
    );

    expect(markup).toContain('name="variantId"');
    expect(markup).toContain('value="variant-red-large"');
    expect(addButton(markup)).not.toContain('disabled=""');
  });

  it('disables a sold-out selected variant', () => {
    const markup = renderToStaticMarkup(
      createElement(AddToCartForm, {
        variantId: 'variant-sold-out',
        disabled: true,
      }),
    );

    expect(addButton(markup)).toContain('disabled=""');
  });

  it('disables when no variant is selected', () => {
    const markup = renderToStaticMarkup(
      createElement(AddToCartForm, {
        variantId: '',
        disabled: false,
      }),
    );

    expect(addButton(markup)).toContain('disabled=""');
  });
});
