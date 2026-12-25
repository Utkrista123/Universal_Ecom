import {
  BadRequestException,
  Injectable,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type {
  TenantDbClient,
  TenantDbTransactionClient,
} from '../../infra/database/tenant-db.service.js';
import { TenantDbService } from '../../infra/database/tenant-db.service.js';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { availableSlug } from './catalog-slug.js';
import { isRetryableCategoryMoveError, shouldRetryCategoryMove } from './catalog-move-retry.js';
import type {
  CategoryCreateInput,
  CategoryUpdateInput,
  ProductCreateInput,
  ProductListInput,
  ProductUpdateInput,
  OptionCreateInput,
  OptionValueCreateInput,
  VariantInput,
  VariantUpdateInput,
} from './catalog.schemas.js';

const productRelations = {
  images: { orderBy: [{ position: 'asc' as const }, { id: 'asc' as const }] },
  variants: {
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
    include: { inventoryLevel: true, optionValues: { select: { optionValueId: true } } },
  },
};

function uniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

function conflict(message: string): ConflictException {
  return new ConflictException(message, { errorCode: 'CONFLICT' });
}

function notFound(message: string): NotFoundException {
  return new NotFoundException(message, { errorCode: 'NOT_FOUND' });
}

function cursorEncode(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id })).toString(
    'base64url',
  );
}

function cursorDecode(cursor: string | undefined): { createdAt: Date; id: string } | undefined {
  if (!cursor) return undefined;
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      typeof value !== 'object' ||
      value === null ||
      !('createdAt' in value) ||
      !('id' in value) ||
      typeof value.createdAt !== 'string' ||
      typeof value.id !== 'string' ||
      !Number.isFinite(Date.parse(value.createdAt)) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.id)
    )
      throw new Error();
    return { createdAt: new Date(value.createdAt), id: value.id };
  } catch {
    throw new BadRequestException('The product cursor is invalid.', {
      errorCode: 'INVALID_CURSOR',
    });
  }
}

@Injectable()
export class CatalogService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly tenantContext: TenantContextService,
  ) {}

  private get db(): TenantDbClient {
    return this.tenantDb.db;
  }

  private get currency(): string {
    return this.tenantContext.requireStore().currency;
  }

  private async recalculateLowestActiveVariantPrice(
    tx: TenantDbTransactionClient,
    productId: string,
  ): Promise<void> {
    const result = await tx.variant.aggregate({
      where: { productId, status: 'ACTIVE' },
      _min: { priceAmount: true },
    });
    await tx.product.update({
      where: { id: productId },
      data: { lowestActiveVariantPrice: result._min.priceAmount },
    });
  }

  async listCategories() {
    return this.db.category.findMany({
      orderBy: [{ parentId: 'asc' }, { position: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      select: { id: true, parentId: true, name: true, slug: true, position: true },
    });
  }

  async createCategory(input: CategoryCreateInput) {
    const storeId = this.tenantContext.requireStore().id;
    if (input.parentId) await this.requireCategory(input.parentId);
    const base = input.slug ?? input.name;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const candidate = await availableSlug(base, async (value) =>
        Boolean(await this.db.category.findFirst({ where: { slug: value }, select: { id: true } })),
      );
      try {
        return await this.db.category.create({
          data: {
            storeId,
            name: input.name,
            slug: candidate,
            position: input.position,
            parentId: input.parentId ?? null,
          },
          select: { id: true, parentId: true, name: true, slug: true, position: true },
        });
      } catch (error) {
        if (!uniqueViolation(error)) throw error;
      }
    }
    throw conflict('A category with a similar slug already exists. Try a different name.');
  }

  async updateCategory(categoryId: string, input: CategoryUpdateInput) {
    await this.requireCategory(categoryId);
    const data: { name?: string; slug?: string; position?: number } = {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.position === undefined ? {} : { position: input.position }),
    };
    if (input.slug !== undefined) {
      data.slug = await availableSlug(input.slug, async (value) =>
        Boolean(
          await this.db.category.findFirst({
            where: { slug: value, id: { not: categoryId } },
            select: { id: true },
          }),
        ),
      );
    }
    try {
      return await this.db.category.update({
        where: { id: categoryId },
        data,
        select: { id: true, parentId: true, name: true, slug: true, position: true },
      });
    } catch (error) {
      if (uniqueViolation(error)) throw conflict('The category slug is already in use.');
      throw error;
    }
  }

  async moveCategory(categoryId: string, parentId: string | null) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.db.$transaction(
          async (tx) => {
            const category = await tx.category.findUnique({ where: { id: categoryId } });
            if (!category) throw notFound('Category not found.');
            if (parentId === categoryId) throw conflict('A category cannot be its own parent.');
            if (parentId) {
              let ancestorId: string | null = parentId;
              const visited = new Set<string>();
              while (ancestorId) {
                if (ancestorId === categoryId)
                  throw conflict('Moving this category would create a cycle.');
                if (visited.has(ancestorId))
                  throw conflict('The category tree already contains a cycle.');
                visited.add(ancestorId);
                const ancestor: { parentId: string | null } | null = await tx.category.findUnique({
                  where: { id: ancestorId },
                  select: { parentId: true },
                });
                if (!ancestor) throw notFound('Category not found.');
                ancestorId = ancestor.parentId;
              }
            }
            return tx.category.update({
              where: { id: categoryId },
              data: { parentId },
              select: { id: true, parentId: true, name: true, slug: true, position: true },
            });
          },
          { isolationLevel: 'Serializable' },
        );
      } catch (error) {
        if (!isRetryableCategoryMoveError(error)) throw error;
        if (!shouldRetryCategoryMove(error, attempt))
          throw conflict('Category move could not be completed.');
      }
    }
    throw conflict('Category move could not be completed.');
  }

  async deleteCategory(categoryId: string): Promise<void> {
    await this.requireCategory(categoryId);
    const [child, product] = await Promise.all([
      this.db.category.findFirst({ where: { parentId: categoryId }, select: { id: true } }),
      this.db.product.findFirst({ where: { categoryId }, select: { id: true } }),
    ]);
    if (child || product)
      throw conflict('Category must have no child categories or products to delete.');
    try {
      await this.db.category.delete({ where: { id: categoryId } });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2003')
        throw conflict('Category is in use and cannot be deleted.');
      throw error;
    }
  }

  async createProduct(input: ProductCreateInput) {
    const storeId = this.tenantContext.requireStore().id;
    if (input.categoryId) await this.requireCategory(input.categoryId);
    const slugBase = input.slug ?? input.title;
    if (input.slug !== undefined) {
      const existing = await this.db.productSlug.findFirst({
        where: { slug: input.slug },
        select: { id: true },
      });
      if (existing) throw conflict('The product slug is already in use.');
    }
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const slug =
        input.slug ??
        (await availableSlug(slugBase, async (value) =>
          Boolean(
            await this.db.productSlug.findFirst({ where: { slug: value }, select: { id: true } }),
          ),
        ));
      try {
        const productId = await this.db.$transaction(async (tx) => {
          const product = await tx.product.create({
            data: {
              storeId,
              title: input.title,
              slug,
              description: input.description,
              seoTitle: input.seoTitle ?? null,
              seoDescription: input.seoDescription ?? null,
              attributes: input.attributes,
              categoryId: input.categoryId ?? null,
            },
            select: { id: true },
          });
          await tx.productSlug.create({ data: { storeId, productId: product.id, slug } });
          const variant = await tx.variant.create({
            data: {
              storeId,
              productId: product.id,
              title: input.variant.title,
              sku: input.variant.sku,
              priceAmount: input.variant.priceAmount,
              compareAtAmount: input.variant.compareAtAmount ?? null,
              weightGrams: input.variant.weightGrams ?? null,
              trackStock: input.variant.trackStock,
            },
            select: { id: true },
          });
          await tx.inventoryLevel.create({
            data: {
              storeId,
              variantId: variant.id,
              quantityOnHand: input.variant.quantityOnHand,
              allowBackorder: input.variant.allowBackorder,
              lowStockThreshold: input.variant.lowStockThreshold,
            },
          });
          await this.recalculateLowestActiveVariantPrice(tx, product.id);
          return product.id;
        });
        return this.getProduct(productId);
      } catch (error) {
        if (!uniqueViolation(error)) throw error;
        const slugTaken = await this.db.product.findFirst({
          where: { slug },
          select: { id: true },
        });
        if (!slugTaken) throw conflict('The variant SKU is already in use.');
      }
    }
    throw conflict('A product or SKU with the submitted slug already exists.');
  }

  async updateProduct(productId: string, input: ProductUpdateInput) {
    await this.requireProduct(productId);
    if (input.categoryId) await this.requireCategory(input.categoryId);
    const data: {
      title?: string;
      slug?: string;
      description?: string;
      seoTitle?: string | null;
      seoDescription?: string | null;
      attributes?: Record<string, string | number | boolean>;
      categoryId?: string | null;
    } = {
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.seoTitle === undefined ? {} : { seoTitle: input.seoTitle }),
      ...(input.seoDescription === undefined ? {} : { seoDescription: input.seoDescription }),
      ...(input.attributes === undefined ? {} : { attributes: input.attributes }),
      ...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
    };
    if (input.slug !== undefined) data.slug = input.slug;
    try {
      await this.db.$transaction(async (tx) => {
        const current = await tx.product.findUnique({
          where: { id: productId },
          select: { slug: true },
        });
        if (!current) throw notFound('Product not found.');
        if (input.slug !== undefined && data.slug !== current.slug) {
          const taken = await tx.productSlug.findFirst({ where: { slug: data.slug } });
          if (taken && taken.productId !== productId)
            throw conflict('The product slug is already in use.');
          if (!taken) {
            await tx.productSlug.create({
              data: { storeId: this.tenantContext.requireStore().id, productId, slug: data.slug! },
            });
          }
          await tx.product.update({ where: { id: productId }, data });
        } else {
          const { slug: _slug, ...otherData } = data;
          await tx.product.update({ where: { id: productId }, data: otherData });
        }
      });
    } catch (error) {
      if (uniqueViolation(error)) throw conflict('The product slug is already in use.');
      throw error;
    }
    return this.getProduct(productId);
  }

  async getProduct(productId: string) {
    const product = await this.db.product.findUnique({
      where: { id: productId },
      include: productRelations,
    });
    return product ? this.presentProduct(product) : null;
  }

  async listProducts(query: ProductListInput) {
    const cursor = cursorDecode(query.cursor);
    const rows = await this.db.product.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
        ...(query.search
          ? { title: { contains: query.search, mode: 'insensitive' as const } }
          : {}),
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      include: productRelations,
    });
    const hasMore = rows.length > query.limit;
    const items = rows.slice(0, query.limit);
    const last = items.at(-1);
    return {
      items: items.map((product) => this.presentProduct(product)),
      nextCursor: hasMore && last ? cursorEncode(last.createdAt, last.id) : null,
    };
  }

  async setProductStatus(
    productId: string,
    action: 'publish' | 'unpublish' | 'archive' | 'unarchive',
  ) {
    const product = await this.requireProduct(productId);
    let status = product.status;
    let archivedAt = product.archivedAt;
    if (action === 'publish') {
      if (status !== 'DRAFT') throw conflict('Only draft products can be published.');
      const activeVariant = await this.db.variant.findFirst({
        where: { productId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!activeVariant)
        throw conflict('A product needs an active variant before it can be published.');
      status = 'ACTIVE';
    } else if (action === 'unpublish') {
      if (status !== 'ACTIVE') throw conflict('Only active products can be unpublished.');
      status = 'DRAFT';
    } else if (action === 'archive') {
      if (status === 'ARCHIVED') throw conflict('Product is already archived.');
      status = 'ARCHIVED';
      archivedAt = new Date();
    } else {
      if (status !== 'ARCHIVED') throw conflict('Only archived products can be unarchived.');
      status = 'DRAFT';
      archivedAt = null;
    }
    await this.db.product.update({ where: { id: productId }, data: { status, archivedAt } });
    return this.getProduct(productId);
  }

  async addVariant(productId: string, input: VariantInput) {
    const storeId = this.tenantContext.requireStore().id;
    await this.requireProduct(productId);
    try {
      const variant = await this.db.$transaction(async (tx) => {
        await tx.product.update({
          where: { id: productId },
          data: { updatedAt: new Date() },
          select: { id: true },
        });
        const variantCount = await tx.variant.count({ where: { productId } });
        if (variantCount >= 100) throw conflict('A product cannot have more than 100 variants.');
        const selection = await this.resolveOptionSelection(
          tx,
          productId,
          input.optionValueIds,
          true,
        );
        const created = await tx.variant.create({
          data: {
            storeId,
            productId,
            title: input.title,
            sku: input.sku,
            priceAmount: input.priceAmount,
            compareAtAmount: input.compareAtAmount ?? null,
            weightGrams: input.weightGrams ?? null,
            trackStock: input.trackStock,
            optionKey: selection?.optionKey ?? null,
          },
          select: { id: true },
        });
        await tx.inventoryLevel.create({
          data: {
            storeId,
            variantId: created.id,
            quantityOnHand: input.quantityOnHand,
            allowBackorder: input.allowBackorder,
            lowStockThreshold: input.lowStockThreshold,
          },
        });
        await this.recalculateLowestActiveVariantPrice(tx, productId);
        if (selection) {
          await tx.variantOptionValue.createMany({
            data: selection.optionValueIds.map((optionValueId) => ({
              storeId,
              productId,
              variantId: created.id,
              optionId: selection.optionIdsByValue.get(optionValueId)!,
              optionValueId,
            })),
          });
        }
        return created;
      });
      return this.getVariant(variant.id);
    } catch (error) {
      if (uniqueViolation(error)) throw conflict('The variant SKU is already in use.');
      throw error;
    }
  }

  async listOptions(productId: string) {
    await this.requireProduct(productId);
    return this.db.productOption.findMany({
      where: { productId },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      include: { values: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    });
  }

  async createOption(productId: string, input: OptionCreateInput) {
    const storeId = this.tenantContext.requireStore().id;
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.product.update({
          where: { id: productId },
          data: { updatedAt: new Date() },
          select: { id: true },
        });
        const selected = await tx.variantOptionValue.count({ where: { productId } });
        if (selected > 0) throw conflict('Cannot add an option after variants have selections.');
        const count = await tx.productOption.count({ where: { productId } });
        if (count >= 3) throw conflict('A product cannot have more than 3 options.');
        return tx.productOption.create({
          data: { storeId, productId, name: input.name, position: count },
          include: { values: true },
        });
      });
    } catch (error) {
      if (uniqueViolation(error)) throw conflict('An option with this name already exists.');
      throw error;
    }
  }

  async updateOption(optionId: string, input: OptionCreateInput) {
    const option = await this.db.productOption.findUnique({ where: { id: optionId } });
    if (!option) throw notFound('Option not found.');
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.product.update({
          where: { id: option.productId },
          data: { updatedAt: new Date() },
          select: { id: true },
        });
        return tx.productOption.update({
          where: { id: optionId },
          data: { name: input.name },
          include: { values: true },
        });
      });
    } catch (error) {
      if (uniqueViolation(error)) throw conflict('An option with this name already exists.');
      throw error;
    }
  }

  async deleteOption(optionId: string): Promise<void> {
    const option = await this.db.productOption.findUnique({ where: { id: optionId } });
    if (!option) throw notFound('Option not found.');
    await this.db.$transaction(async (tx) => {
      await tx.product.update({
        where: { id: option.productId },
        data: { updatedAt: new Date() },
        select: { id: true },
      });
      if (await tx.variantOptionValue.count({ where: { optionId } }))
        throw conflict('An option used by a variant cannot be deleted.');
      await tx.productOptionValue.deleteMany({ where: { optionId } });
      await tx.productOption.delete({ where: { id: optionId } });
    });
  }

  async createOptionValue(optionId: string, input: OptionValueCreateInput) {
    const option = await this.db.productOption.findUnique({ where: { id: optionId } });
    if (!option) throw notFound('Option not found.');
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.product.update({
          where: { id: option.productId },
          data: { updatedAt: new Date() },
          select: { id: true },
        });
        const count = await tx.productOptionValue.count({ where: { optionId } });
        if (count >= 50) throw conflict('An option cannot have more than 50 values.');
        return tx.productOptionValue.create({
          data: {
            storeId: option.storeId,
            productId: option.productId,
            optionId,
            value: input.value,
          },
        });
      });
    } catch (error) {
      if (uniqueViolation(error)) throw conflict('An option value with this name already exists.');
      throw error;
    }
  }

  async updateOptionValue(valueId: string, input: OptionValueCreateInput) {
    const value = await this.db.productOptionValue.findUnique({ where: { id: valueId } });
    if (!value) throw notFound('Option value not found.');
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.product.update({
          where: { id: value.productId },
          data: { updatedAt: new Date() },
          select: { id: true },
        });
        return tx.productOptionValue.update({
          where: { id: valueId },
          data: { value: input.value },
        });
      });
    } catch (error) {
      if (uniqueViolation(error)) throw conflict('An option value with this name already exists.');
      throw error;
    }
  }

  async deleteOptionValue(valueId: string): Promise<void> {
    const value = await this.db.productOptionValue.findUnique({ where: { id: valueId } });
    if (!value) throw notFound('Option value not found.');
    await this.db.$transaction(async (tx) => {
      await tx.product.update({
        where: { id: value.productId },
        data: { updatedAt: new Date() },
        select: { id: true },
      });
      if (await tx.variantOptionValue.count({ where: { optionValueId: valueId } }))
        throw conflict('An option value used by a variant cannot be deleted.');
      await tx.productOptionValue.delete({ where: { id: valueId } });
    });
  }

  async updateVariant(variantId: string, input: VariantUpdateInput) {
    const current = await this.requireVariant(variantId);
    const nextPrice = input.priceAmount ?? current.priceAmount;
    const nextCompareAt =
      input.compareAtAmount === undefined ? current.compareAtAmount : input.compareAtAmount;
    if (nextCompareAt !== null && nextCompareAt < nextPrice) {
      throw new BadRequestException('Compare-at amount must be at least the price amount.', {
        errorCode: 'VALIDATION_ERROR',
      });
    }
    try {
      await this.db.$transaction(async (tx) => {
        await tx.product.update({
          where: { id: current.productId },
          data: { updatedAt: new Date() },
          select: { id: true },
        });
        const selection = await this.resolveOptionSelection(
          tx,
          current.productId,
          input.optionValueIds,
          false,
        );
        const { optionValueIds: _optionValueIds, ...variantData } = input;
        await tx.variant.update({
          where: { id: variantId },
          data: selection ? { ...variantData, optionKey: selection.optionKey } : variantData,
        });
        await this.recalculateLowestActiveVariantPrice(tx, current.productId);
        if (selection) {
          await tx.variantOptionValue.deleteMany({ where: { variantId } });
          await tx.variantOptionValue.createMany({
            data: selection.optionValueIds.map((optionValueId) => ({
              storeId: current.storeId,
              productId: current.productId,
              variantId,
              optionId: selection.optionIdsByValue.get(optionValueId)!,
              optionValueId,
            })),
          });
        }
      });
    } catch (error) {
      if (uniqueViolation(error)) throw conflict('The variant SKU is already in use.');
      throw error;
    }
    return this.getVariant(variantId);
  }

  async deactivateVariant(variantId: string) {
    const current = await this.requireVariant(variantId);
    await this.db.$transaction(async (tx) => {
      await tx.product.update({
        where: { id: current.productId },
        data: { updatedAt: new Date() },
        select: { id: true },
      });
      await tx.variant.update({ where: { id: variantId }, data: { status: 'INACTIVE' } });
      await this.recalculateLowestActiveVariantPrice(tx, current.productId);
    });
    return this.getVariant(variantId);
  }

  async setStock(
    variantId: string,
    input: { quantityOnHand: number; allowBackorder: boolean; lowStockThreshold: number },
  ) {
    await this.requireVariant(variantId);
    const storeId = this.tenantContext.requireStore().id;
    const stock = await this.db.inventoryLevel.upsert({
      where: { storeId_variantId: { storeId, variantId } },
      create: { storeId, variantId, ...input },
      update: input,
    });
    return stock;
  }

  async addImage(
    productId: string,
    input: { url: string; altText?: string | null; position: number },
  ) {
    await this.requireProduct(productId);
    return this.db.productImage.create({
      data: {
        storeId: this.tenantContext.requireStore().id,
        productId,
        url: input.url,
        altText: input.altText ?? null,
        position: input.position,
      },
    });
  }

  async removeImage(productId: string, imageId: string): Promise<void> {
    await this.requireProduct(productId);
    const image = await this.db.productImage.findFirst({
      where: { id: imageId, productId },
      select: { id: true },
    });
    if (!image) throw notFound('Product image not found.');
    await this.db.productImage.delete({ where: { id: imageId } });
  }

  async reorderImages(productId: string, imageIds: string[]) {
    await this.requireProduct(productId);
    if (new Set(imageIds).size !== imageIds.length) throw conflict('Image IDs must be unique.');
    const images = await this.db.productImage.findMany({
      where: { productId },
      select: { id: true },
    });
    if (images.length !== imageIds.length || images.some((image) => !imageIds.includes(image.id)))
      throw conflict('Reorder must include every image attached to the product exactly once.');
    await this.db.$transaction(async (tx) => {
      for (const [position, imageId] of imageIds.entries()) {
        await tx.productImage.update({ where: { id: imageId }, data: { position } });
      }
    });
    return this.db.productImage.findMany({
      where: { productId },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      select: { id: true, url: true, altText: true, position: true },
    });
  }

  private async requireCategory(id: string) {
    const category = await this.db.category.findUnique({ where: { id } });
    if (!category) throw notFound('Category not found.');
    return category;
  }

  private async requireProduct(id: string) {
    const product = await this.db.product.findUnique({ where: { id } });
    if (!product) throw notFound('Product not found.');
    return product;
  }

  private async requireVariant(id: string) {
    const variant = await this.db.variant.findUnique({ where: { id } });
    if (!variant) throw notFound('Variant not found.');
    return variant;
  }

  private async resolveOptionSelection(
    tx: TenantDbTransactionClient,
    productId: string,
    optionValueIds: string[] | undefined,
    creating: boolean,
  ) {
    const options = await tx.productOption.findMany({ where: { productId }, select: { id: true } });
    if (options.length === 0) {
      if (optionValueIds && optionValueIds.length > 0)
        throw conflict('Option values cannot be selected on a product without options.');
      return null;
    }
    if (!optionValueIds) {
      if (creating) throw conflict('A new variant must select one value from every option.');
      return null;
    }
    if (optionValueIds.length !== options.length)
      throw conflict('A variant must select exactly one value from every option.');
    if (new Set(optionValueIds).size !== optionValueIds.length)
      throw conflict('A variant cannot select the same option value twice.');
    const values = await tx.productOptionValue.findMany({
      where: { id: { in: optionValueIds }, productId },
      select: { id: true, optionId: true },
    });
    if (values.length !== optionValueIds.length)
      throw conflict('Option values must belong to the same product and store.');
    const optionIds = new Set(options.map(({ id }) => id));
    if (
      values.some(({ optionId }) => !optionIds.has(optionId)) ||
      new Set(values.map(({ optionId }) => optionId)).size !== options.length
    )
      throw conflict('A variant must select exactly one value from every option.');
    return {
      optionValueIds: [...optionValueIds].sort(),
      optionKey: [...optionValueIds].sort().join(','),
      optionIdsByValue: new Map(values.map(({ id, optionId }) => [id, optionId])),
    };
  }

  private async getVariant(id: string) {
    const variant = await this.db.variant.findUnique({
      where: { id },
      include: { inventoryLevel: true, optionValues: { select: { optionValueId: true } } },
    });
    if (!variant) throw notFound('Variant not found.');
    return {
      id: variant.id,
      title: variant.title,
      sku: variant.sku,
      price: { amount: variant.priceAmount, currency: this.currency },
      compareAt:
        variant.compareAtAmount === null
          ? null
          : { amount: variant.compareAtAmount, currency: this.currency },
      trackStock: variant.trackStock,
      weightGrams: variant.weightGrams,
      optionKey: variant.optionKey,
      optionValueIds: variant.optionValues.map(({ optionValueId }) => optionValueId),
      status: variant.status,
      inventoryLevel: variant.inventoryLevel,
    };
  }

  private presentProduct(
    product: NonNullable<Awaited<ReturnType<CatalogService['findProductWithRelations']>>>,
  ) {
    return {
      id: product.id,
      title: product.title,
      slug: product.slug,
      description: product.description,
      lowestActiveVariantPrice: product.lowestActiveVariantPrice,
      seoTitle: product.seoTitle,
      seoDescription: product.seoDescription,
      attributes: product.attributes as Record<string, string | number | boolean>,
      status: product.status,
      archivedAt: product.archivedAt,
      categoryId: product.categoryId,
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
      images: product.images,
      variants: product.variants.map((variant) => ({
        id: variant.id,
        title: variant.title,
        sku: variant.sku,
        price: { amount: variant.priceAmount, currency: this.currency },
        compareAt:
          variant.compareAtAmount === null
            ? null
            : { amount: variant.compareAtAmount, currency: this.currency },
        trackStock: variant.trackStock,
        weightGrams: variant.weightGrams,
        optionKey: variant.optionKey,
        optionValueIds: variant.optionValues.map(({ optionValueId }) => optionValueId),
        status: variant.status,
        inventoryLevel: variant.inventoryLevel,
      })),
    };
  }

  private findProductWithRelations(productId: string) {
    return this.db.product.findUnique({ where: { id: productId }, include: productRelations });
  }
}
