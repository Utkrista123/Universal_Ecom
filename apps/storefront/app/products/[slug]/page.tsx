import { notFound, permanentRedirect } from 'next/navigation';
import { Container } from '@repo/ui';
import { ProductGallery } from '../../../components/storefront-interactions';
import { VariantPicker } from '../../../components/variant-picker';
import { storefrontClient, storefrontLocale } from '../../../lib/storefront-api';
import MarkdownIt from 'markdown-it';
import { productMetadata } from '../../../lib/product-metadata';

const markdown = new MarkdownIt({ html: false, linkify: false });
markdown.validateLink = (url) => {
  const normalized = url.trim().toLowerCase();
  if (normalized.startsWith('//')) return false;
  return /^(?:https?:|mailto:|\/|#|[^:]+$)/.test(normalized);
};

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const result = await storefrontClient().GET('/v1/storefront/products/{slug}', {
    params: { path: { slug } },
  });
  if (result.error || !result.data) return {};
  if ('redirect' in result.data) permanentRedirect(`/products/${result.data.redirect.slug}`);
  return productMetadata(result.data);
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const result = await storefrontClient().GET('/v1/storefront/products/{slug}', {
    params: { path: { slug } },
  });
  if (result.error || !result.data) notFound();
  const product = result.data;
  if ('redirect' in product) permanentRedirect(`/products/${product.redirect.slug}`);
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
            <div
              className="prose mt-5 text-muted"
              dangerouslySetInnerHTML={{ __html: markdown.render(product.description) }}
            />
            {Object.keys(product.attributes).length > 0 && (
              <dl className="mt-5 space-y-2 text-sm">
                {Object.entries(product.attributes).map(([key, value]) => (
                  <div key={key} className="flex gap-2">
                    <dt className="font-semibold">{key}</dt>
                    <dd>{String(value)}</dd>
                  </div>
                ))}
              </dl>
            )}
            <VariantPicker options={product.options} variants={product.variants} locale={locale} />
          </div>
        </div>
      </Container>
    </main>
  );
}
