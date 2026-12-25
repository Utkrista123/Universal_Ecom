import { describe, expect, it } from 'vitest';
import { demoCatalogs, demoVariantOptionKey } from './demo-catalog.js';

describe('demo catalog definitions', () => {
  it('provides exactly 30 unique, themed products per store', () => {
    expect(Object.keys(demoCatalogs).sort()).toEqual(['store-a', 'store-b']);
    for (const [store, definition] of Object.entries(demoCatalogs)) {
      expect(definition.products.length, store).toBe(30);
      expect(new Set(definition.products.map((product) => product.slug)).size).toBe(
        definition.products.length,
      );
      const variants = definition.products.flatMap((product) => product.variants);
      expect(new Set(variants.map((variant) => variant.sku)).size).toBe(variants.length);
    }

    expect(demoCatalogs['store-a'].categories.map(({ slug }) => slug)).toContain('tops');
    expect(demoCatalogs['store-a'].categories.map(({ slug }) => slug)).toContain('footwear');
    expect(demoCatalogs['store-b'].categories.map(({ slug }) => slug)).toContain('electronics');
    expect(demoCatalogs['store-b'].categories.map(({ slug }) => slug)).toContain('kitchen');
  });

  it('keeps slugs, SKUs, categories and option links database-valid', () => {
    for (const [store, definition] of Object.entries(demoCatalogs)) {
      expect(definition.categories.length, store).toBeGreaterThanOrEqual(5);
      expect(new Set(definition.categories.map(({ slug }) => slug)).size).toBe(
        definition.categories.length,
      );

      for (const product of definition.products) {
        expect(product.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        expect(
          definition.categories.some(({ slug }) => slug === product.categorySlug),
          `${store}/${product.slug}`,
        ).toBe(true);
        expect(product.variants.length, `${store}/${product.slug}`).toBeGreaterThan(0);

        const activeVariantPrices = product.variants
          .filter(({ status }) => status !== 'INACTIVE')
          .map(({ priceAmount }) => priceAmount);
        expect(activeVariantPrices.length, `${store}/${product.slug} lowest price`).toBeGreaterThan(
          0,
        );
        expect(
          Math.min(...activeVariantPrices),
          `${store}/${product.slug} lowest price`,
        ).toBeGreaterThan(0);

        for (const variant of product.variants) {
          expect(variant.sku).toMatch(/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/);
          expect(variant.priceAmount).toBeGreaterThan(0);
          if (variant.compareAtAmount !== undefined) {
            expect(
              variant.compareAtAmount,
              `${store}/${product.slug}/${variant.sku} sale price`,
            ).toBeGreaterThanOrEqual(variant.priceAmount);
          }
          if (variant.optionValues) {
            for (const value of variant.optionValues) {
              expect(
                product.options?.flatMap((option) => option.values).includes(value),
                `${store}/${product.slug}/${variant.sku} option value ${value}`,
              ).toBe(true);
            }
          }
        }
      }
    }
  });

  it('covers the required demo catalog behaviors', () => {
    for (const [store, definition] of Object.entries(demoCatalogs)) {
      const products = definition.products;
      expect(
        products.some(({ variants }) => variants.some(({ compareAtAmount }) => compareAtAmount)),
        store,
      ).toBe(true);
      expect(
        products.some(({ variants }) => variants.some(({ trackStock }) => trackStock === false)),
        store,
      ).toBe(true);
      expect(
        products.some(({ variants }) =>
          variants.some(({ quantityOnHand }) => quantityOnHand === 0),
        ),
        store,
      ).toBe(true);
      expect(
        products.some(({ variants }) => variants.some(({ status }) => status === 'INACTIVE')),
        store,
      ).toBe(true);
      expect(
        products.some(({ options }) => options?.length),
        store,
      ).toBe(true);
      expect(
        products.some(({ seoTitle, seoDescription }) => seoTitle && seoDescription),
        store,
      ).toBe(true);
      expect(
        products.some(({ attributes }) => attributes && Object.keys(attributes).length > 0),
        store,
      ).toBe(true);
      expect(
        products.some(({ variants }) =>
          variants.some(({ weightGrams }) => weightGrams !== undefined),
        ),
        store,
      ).toBe(true);
      expect(
        products.some(({ variants }) => variants.some(({ optionValues }) => optionValues?.length)),
        store,
      ).toBe(true);
      expect(
        products.some(
          ({ variants }) =>
            new Set(variants.map(({ priceAmount }) => priceAmount)).size < variants.length,
        ),
        `${store} equal-price variants`,
      ).toBe(true);
    }
  });

  it('normalizes option keys deterministically', () => {
    expect(demoVariantOptionKey(['option-c', 'option-a', 'option-c', 'option-b'])).toBe(
      'option-a,option-b,option-c',
    );
  });
});
