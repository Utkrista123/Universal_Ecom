import Link from 'next/link';
import type { ReactNode } from 'react';
import { Container, ProductGrid } from '@repo/ui';
import { storefrontClient, storefrontLocale, rupeesToPaisa } from '../../lib/storefront-api';

type SearchParams = Record<string, string | string[] | undefined>;
const value = (params: SearchParams, key: string) =>
  typeof params[key] === 'string' ? (params[key] as string) : '';
function filters(params: SearchParams) {
  const category = value(params, 'category').trim();
  const search = value(params, 'search').trim();
  const minPrice = rupeesToPaisa(value(params, 'minPrice'));
  const maxPrice = rupeesToPaisa(value(params, 'maxPrice'));
  const stock = value(params, 'inStock');
  const inStock = stock === 'true' || stock === 'false' ? (stock as 'true' | 'false') : undefined;
  const sortValue = value(params, 'sort');
  const sort: 'newest' | 'price_asc' | 'price_desc' =
    sortValue === 'price_asc' || sortValue === 'price_desc' ? sortValue : 'newest';
  return {
    category: category || undefined,
    search: search || undefined,
    minPrice,
    maxPrice,
    inStock,
    sort,
  };
}
function filterString(selected: ReturnType<typeof filters>) {
  const query = new URLSearchParams();
  if (selected.category) query.set('category', selected.category);
  if (selected.search) query.set('search', selected.search);
  if (selected.minPrice !== undefined) query.set('minPrice', String(selected.minPrice / 100));
  if (selected.maxPrice !== undefined) query.set('maxPrice', String(selected.maxPrice / 100));
  if (selected.inStock !== undefined) query.set('inStock', String(selected.inStock));
  if (selected.sort !== 'newest') query.set('sort', selected.sort);
  return query.toString();
}

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const selected = filters(params);
  const minInput = value(params, 'minPrice');
  const maxInput = value(params, 'maxPrice');
  const invalidRange =
    selected.minPrice !== undefined &&
    selected.maxPrice !== undefined &&
    selected.minPrice > selected.maxPrice;
  if (invalidRange)
    return (
      <ListingShell selected={selected} minInput={minInput} maxInput={maxInput}>
        <p className="rounded-lg bg-surface p-4 text-sm">
          Minimum price must be less than or equal to maximum price.
        </p>
      </ListingShell>
    );
  const cursor = value(params, 'cursor') || undefined;
  const client = storefrontClient();
  const result = await client.GET('/v1/storefront/products', {
    params: { query: { ...selected, cursor, limit: 20 } },
  });
  const invalidCursor =
    result.error && 'code' in result.error && result.error.code === 'INVALID_CURSOR';
  const page = invalidCursor
    ? await client.GET('/v1/storefront/products', { params: { query: { ...selected, limit: 20 } } })
    : result;
  if (page.error || !page.data)
    return (
      <ListingShell selected={selected} minInput={minInput} maxInput={maxInput}>
        <p className="rounded-lg bg-surface p-4">
          Products are temporarily unavailable. Please try again.
        </p>
      </ListingShell>
    );
  const base = filterString(selected);
  const firstPage = base ? `/products?${base}` : '/products';
  return (
    <ListingShell selected={selected} minInput={minInput} maxInput={maxInput}>
      <ProductGrid products={page.data.items} locale={storefrontLocale()} />
      <div className="mt-12 flex justify-between">
        {cursor ? (
          <Link className="rounded-lg border border-line px-4 py-3 font-semibold" href={firstPage}>
            Back to first page
          </Link>
        ) : (
          <span />
        )}
        {page.data.nextCursor && (
          <Link
            className="rounded-lg border border-line px-4 py-3 font-semibold"
            href={`/products?${base}${base ? '&' : ''}cursor=${encodeURIComponent(page.data.nextCursor)}`}
          >
            Next page
          </Link>
        )}
      </div>
    </ListingShell>
  );
}

function ListingShell({
  children,
  selected,
  minInput,
  maxInput,
}: {
  children: ReactNode;
  selected: ReturnType<typeof filters>;
  minInput: string;
  maxInput: string;
}) {
  return (
    <main>
      <Container className="py-10">
        <h1 className="font-heading text-4xl font-bold">Products</h1>
        <form
          method="get"
          className="product-filters mt-8 grid gap-4 rounded-lg bg-surface p-4 md:grid-cols-5"
        >
          <input
            name="category"
            defaultValue={selected.category ?? ''}
            placeholder="Category"
            className="rounded border border-line bg-page px-3 py-3"
          />
          <select
            name="sort"
            defaultValue={selected.sort}
            className="rounded border border-line bg-page px-3 py-3"
          >
            <option value="newest">Newest</option>
            <option value="price_asc">Price: low to high</option>
            <option value="price_desc">Price: high to low</option>
          </select>
          <input
            name="search"
            defaultValue={selected.search ?? ''}
            placeholder="Search"
            className="rounded border border-line bg-page px-3 py-3"
          />
          <input
            name="minPrice"
            defaultValue={minInput}
            inputMode="decimal"
            placeholder="Min rupees"
            className="rounded border border-line bg-page px-3 py-3"
          />
          <input
            name="maxPrice"
            defaultValue={maxInput}
            inputMode="decimal"
            placeholder="Max rupees"
            className="rounded border border-line bg-page px-3 py-3"
          />
          <select
            name="inStock"
            defaultValue={selected.inStock ?? ''}
            className="rounded border border-line bg-page px-3 py-3"
          >
            <option value="">All stock</option>
            <option value="true">In stock</option>
            <option value="false">Sold out</option>
          </select>
          <div className="flex gap-3 md:col-span-5">
            <button
              className="rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground"
              type="submit"
            >
              Apply filters
            </button>
            <Link
              href="/products"
              className="rounded-lg border border-line px-5 py-3 font-semibold"
            >
              Clear filters
            </Link>
          </div>
        </form>
        <div className="mt-10">{children}</div>
      </Container>
    </main>
  );
}
