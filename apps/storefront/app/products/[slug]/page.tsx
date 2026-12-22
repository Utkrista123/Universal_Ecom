import { notFound } from 'next/navigation';
import { Container } from '@repo/ui';
import { AddToCartForm } from '../../../components/cart-forms';
import { ProductGallery } from '../../../components/storefront-interactions';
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
          <ProductGallery images={product.images} title={product.title} />
          <div>
            <h1 className="font-heading text-4xl font-bold">{product.title}</h1>
            <p className="mt-5 whitespace-pre-line text-muted">{product.description}</p>
            {selected && (
              <AddToCartForm
                variantId={selected.id}
                disabled={!selected.inStock}
                variants={product.variants}
                locale={locale}
              />
            )}
          </div>
        </div>
      </Container>
    </main>
  );
}
