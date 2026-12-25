import { z } from 'zod';

const uuid = z.string().uuid();
const slug = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const nonnegativeInt = z.number().int().min(0).max(2_147_483_647);
const attributes = z
  .record(z.string().max(50), z.union([z.string().max(200), z.number(), z.boolean()]))
  .refine((value) => Object.keys(value).length <= 20, 'Attributes may contain at most 20 keys.');
const weightGrams = z.number().int().min(0).max(1_000_000).nullable().optional();
const seoTitle = z.string().trim().min(1).max(70).nullable().optional();
const seoDescription = z.string().trim().min(1).max(160).nullable().optional();
const pageSchema = z
  .object({
    cursor: z.string().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional(),
    categoryId: uuid.optional(),
    search: z.string().trim().max(120).optional(),
  })
  .strict();

export const categoryListSchema = z.object({}).strict();
export const categoryCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    slug: slug.optional(),
    position: nonnegativeInt.default(0),
    parentId: uuid.nullable().optional(),
  })
  .strict();
export const categoryUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    slug: slug.optional(),
    position: nonnegativeInt.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required.');
export const categoryMoveSchema = z.object({ parentId: uuid.nullable() }).strict();
export const categoryParamSchema = z.object({ categoryId: uuid }).strict();

const variantInputSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    sku: z.string().trim().min(1).max(120),
    priceAmount: nonnegativeInt,
    compareAtAmount: nonnegativeInt.nullable().optional(),
    trackStock: z.boolean().default(true),
    quantityOnHand: nonnegativeInt.default(0),
    allowBackorder: z.boolean().default(false),
    lowStockThreshold: nonnegativeInt.default(0),
    weightGrams,
    optionValueIds: z.array(uuid).max(3).optional(),
  })
  .strict()
  .refine((value) => value.compareAtAmount == null || value.compareAtAmount >= value.priceAmount, {
    path: ['compareAtAmount'],
    message: 'Compare-at amount must be at least the price amount.',
  });

export const productCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    slug: slug.optional(),
    description: z.string().max(50_000).default(''),
    seoTitle,
    seoDescription,
    attributes: attributes.default({}),
    categoryId: uuid.nullable().optional(),
    variant: variantInputSchema,
  })
  .strict();
export const productUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    slug: slug.optional(),
    description: z.string().max(50_000).optional(),
    seoTitle,
    seoDescription,
    attributes: attributes.optional(),
    categoryId: uuid.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required.');
export const productParamSchema = z.object({ productId: uuid }).strict();
export const productListSchema = pageSchema;

export const variantCreateSchema = variantInputSchema;
export const variantUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    sku: z.string().trim().min(1).max(120).optional(),
    priceAmount: nonnegativeInt.optional(),
    compareAtAmount: nonnegativeInt.nullable().optional(),
    trackStock: z.boolean().optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    weightGrams,
    optionValueIds: z.array(uuid).max(3).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required.');
export const variantParamSchema = z.object({ variantId: uuid }).strict();
export const stockUpdateSchema = z
  .object({
    quantityOnHand: nonnegativeInt,
    allowBackorder: z.boolean(),
    lowStockThreshold: nonnegativeInt,
  })
  .strict();

export const optionCreateSchema = z.object({ name: z.string().trim().min(1).max(50) }).strict();
export const optionUpdateSchema = optionCreateSchema;
export const optionValueCreateSchema = z
  .object({ value: z.string().trim().min(1).max(100) })
  .strict();
export const optionValueUpdateSchema = optionValueCreateSchema;
export const optionParamSchema = z.object({ optionId: uuid }).strict();
export const optionValueParamSchema = z.object({ valueId: uuid }).strict();

export const imageCreateSchema = z
  .object({
    url: z.url().refine((value) => ['http:', 'https:'].includes(new URL(value).protocol)),
    altText: z.string().trim().max(500).nullable().optional(),
    position: nonnegativeInt.default(0),
  })
  .strict();
export const imageParamSchema = z.object({ productId: uuid, imageId: uuid }).strict();
export const imageReorderSchema = z.object({ imageIds: z.array(uuid).min(1).max(100) }).strict();

export const sharedErrorSchema = z.strictObject({
  error: z.strictObject({ code: z.string(), message: z.string(), requestId: z.string() }),
});

export type CategoryCreateInput = z.output<typeof categoryCreateSchema>;
export type CategoryUpdateInput = z.output<typeof categoryUpdateSchema>;
export type ProductCreateInput = z.output<typeof productCreateSchema>;
export type ProductUpdateInput = z.output<typeof productUpdateSchema>;
export type VariantInput = z.output<typeof variantInputSchema>;
export type VariantUpdateInput = z.output<typeof variantUpdateSchema>;
export type ProductListInput = z.output<typeof productListSchema>;
export type OptionCreateInput = z.output<typeof optionCreateSchema>;
export type OptionValueCreateInput = z.output<typeof optionValueCreateSchema>;
