import type { ReactNode } from 'react';
import { Price } from './components';

type Money = { amount: number; currency: string };
type Product = {
  title: string;
  slug: string;
  primaryImage: { url: string; altText: string | null } | null;
  priceRange: { min: Money; max: Money; compareAt: Money | null };
  inStock: boolean;
};

export function ProductCard({ product, locale }: { product: Product; locale: string }) {
  const { min, max, compareAt } = product.priceRange;
  const sale = compareAt !== null && compareAt.amount > max.amount;
  return (
    <article className="group min-w-0 transition-transform hover:-translate-y-1">
      <a
        href={`/products/${product.slug}`}
        className="block rounded-lg focus-visible:outline-offset-4"
      >
        <div className="relative aspect-[var(--product-image-ratio)] overflow-hidden rounded-lg bg-surface shadow-sm transition-shadow group-hover:shadow-md">
          {sale && (
            <span className="absolute left-3 top-3 z-10 rounded-full bg-primary px-3 py-1 text-xs font-bold text-primary-foreground">
              Sale
            </span>
          )}
          {!product.inStock && (
            <span className="absolute right-3 top-3 z-10 rounded-full bg-ink px-3 py-1 text-xs font-bold text-page">
              Sold out
            </span>
          )}
          {product.primaryImage ? (
            <img
              src={product.primaryImage.url}
              alt={product.primaryImage.altText ?? product.title}
              className="h-full w-full object-cover transition-transform group-hover:scale-[1.04]"
            />
          ) : (
            <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted">
              No image available
            </div>
          )}
        </div>
        <h2 className="mt-3 font-heading text-base font-semibold">{product.title}</h2>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
          {min.amount === max.amount ? (
            <Price amount={min.amount} currency={min.currency} locale={locale} />
          ) : (
            <>
              <Price amount={min.amount} currency={min.currency} locale={locale} />–
              <Price amount={max.amount} currency={max.currency} locale={locale} />
            </>
          )}
          {sale && (
            <span className="text-muted line-through">
              <Price amount={compareAt.amount} currency={compareAt.currency} locale={locale} />
            </span>
          )}
        </div>
        {!product.inStock && <p className="mt-2 text-sm font-semibold text-muted">Sold out</p>}
      </a>
    </article>
  );
}

export function ProductGrid({
  products,
  locale,
  empty,
}: {
  products: Product[];
  locale: string;
  empty?: ReactNode;
}) {
  if (products.length === 0)
    return <>{empty ?? <p className="py-12 text-center text-muted">No products found.</p>}</>;
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-10 md:grid-cols-3 lg:grid-cols-4">
      {products.map((product) => (
        <ProductCard key={product.slug} product={product} locale={locale} />
      ))}
    </div>
  );
}
