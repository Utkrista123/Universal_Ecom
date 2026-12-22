import { notFound } from 'next/navigation';
import { Container, Price } from '@repo/ui';
import { AddToCartForm } from '../../../components/cart-forms';
import { storefrontClient, storefrontLocale } from '../../../lib/storefront-api';

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const result = await storefrontClient().GET('/v1/storefront/products/{slug}', {
    params: { path: { slug } },
  });
  if (result.error || !result.data) notFound();
  const product = result.data;
  const selected = product.variants.find((variant) => variant.inStock) ?? product.variants[0];
  const locale = storefrontLocale();
  return (
    <main>
      <Container className="py-8">
        <nav className="text-sm text-muted">
          <a href="/">Home</a> <span aria-hidden="true">/</span>{' '}
          {product.category.map((category) => (
            <span key={category.slug}>
              <a href={`/products?category=${category.slug}`}>{category.name}</a>{' '}
              <span aria-hidden="true">/</span>{' '}
            </span>
          ))}
          <span>{product.title}</span>
        </nav>
        <div className="mt-8 grid gap-10 md:grid-cols-2">
          <div className="grid grid-cols-2 gap-3">
            {product.images.map((image) => (
              <div
                key={image.url}
                className="relative aspect-[var(--product-image-ratio)] overflow-hidden rounded-lg bg-surface"
              >
                <img
                  src={image.url}
                  alt={image.altText ?? product.title}
                  className="h-full w-full object-cover"
                />
              </div>
            ))}
          </div>
          <div>
            <h1 className="font-heading text-4xl font-bold">{product.title}</h1>
            <p className="mt-5 whitespace-pre-line text-muted">{product.description}</p>
            <div className="mt-8 space-y-3">
              {product.variants.map((variant) => (
                <div
                  key={variant.id}
                  className={`rounded-lg border p-4 ${selected?.id === variant.id ? 'border-primary' : 'border-line'}`}
                >
                  <div className="flex items-center justify-between gap-4">
                    <span className="font-semibold">{variant.title}</span>
                    <Price
                      amount={variant.price.amount}
                      currency={variant.price.currency}
                      locale={locale}
                    />
                  </div>
                  <p className="mt-1 text-sm text-muted">
                    {variant.inStock ? 'In stock' : 'Sold out'}
                  </p>
                </div>
              ))}
            </div>
            {selected && <AddToCartForm variantId={selected.id} disabled={!selected.inStock} />}
          </div>
        </div>
      </Container>
    </main>
  );
}
