import { z } from 'zod';

const uuid = z.string().uuid();
const nonnegativeAmount = z.coerce.number().int().min(0).max(2_147_483_647);

export const storefrontCategoryQuerySchema = z.object({}).strict();
export const storefrontProductListSchema = z
  .object({
    cursor: z.string().min(1).optional(),
    sort: z.enum(['newest', 'price_asc', 'price_desc']).default('newest'),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    category: z.string().trim().min(1).max(120).optional(),
    search: z.string().trim().min(1).max(120).optional(),
    minPrice: nonnegativeAmount.optional(),
    maxPrice: nonnegativeAmount.optional(),
    inStock: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
  })
  .strict()
  .refine(
    (query) =>
      query.minPrice === undefined ||
      query.maxPrice === undefined ||
      query.minPrice <= query.maxPrice,
    { path: ['maxPrice'], message: 'maxPrice must be greater than or equal to minPrice.' },
  );
export const storefrontProductSlugSchema = z
  .object({ slug: z.string().trim().min(1).max(120) })
  .strict();

export const storefrontMoneySchema = z.strictObject({
  amount: z.number().int(),
  currency: z.string(),
});
export const storefrontImageSchema = z.strictObject({
  url: z.string(),
  altText: z.string().nullable(),
});
export const storefrontCategorySchema: z.ZodType = z.lazy(() =>
  z.strictObject({
    name: z.string(),
    slug: z.string(),
    children: z.array(storefrontCategorySchema),
  }),
);
export const storefrontCategoryListSchema = z.array(storefrontCategorySchema);
export const storefrontProductSummarySchema = z.strictObject({
  id: uuid,
  title: z.string(),
  slug: z.string(),
  primaryImage: storefrontImageSchema.nullable(),
  priceRange: z.strictObject({
    min: storefrontMoneySchema,
    max: storefrontMoneySchema,
    compareAt: storefrontMoneySchema.nullable(),
  }),
  inStock: z.boolean(),
  categorySlug: z.string().nullable(),
});
export const storefrontProductPageSchema = z.strictObject({
  items: z.array(storefrontProductSummarySchema),
  nextCursor: z.string().nullable(),
});
const storefrontProductDetail = z.strictObject({
  id: uuid,
  title: z.string(),
  slug: z.string(),
  description: z.string(),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  options: z.array(
    z.strictObject({
      id: uuid,
      name: z.string(),
      position: z.number().int(),
      values: z.array(z.strictObject({ id: uuid, value: z.string(), position: z.number().int() })),
    }),
  ),
  images: z.array(storefrontImageSchema),
  variants: z.array(
    z.strictObject({
      id: uuid,
      title: z.string(),
      sku: z.string(),
      price: storefrontMoneySchema,
      compareAt: storefrontMoneySchema.nullable(),
      inStock: z.boolean(),
      optionValueIds: z.array(uuid),
    }),
  ),
  category: z.array(z.strictObject({ name: z.string(), slug: z.string() })),
});
export const storefrontProductDetailSchema = z.union([
  storefrontProductDetail,
  z.strictObject({ redirect: z.strictObject({ slug: z.string() }) }),
]);
export const sharedErrorSchema = z.strictObject({
  error: z.strictObject({ code: z.string(), message: z.string(), requestId: z.string() }),
});
