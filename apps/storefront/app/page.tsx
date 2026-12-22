import { Container, ProductGrid } from '@repo/ui';
import { storefrontClient, storefrontLocale } from '../lib/storefront-api';

export default async function HomePage() {
  const { data, error } = await storefrontClient().GET('/v1/storefront/products', {
    params: { query: { limit: 8 } },
  });
  if (error || !data)
    return (
      <Container className="py-16">
        <p className="text-muted">Products are temporarily unavailable.</p>
      </Container>
    );
  return (
    <main>
      <section className="bg-surface">
        <Container className="py-16 md:py-24">
          <p className="text-sm text-muted">New collection</p>
          <h1 className="mt-3 max-w-2xl font-heading text-4xl font-bold md:text-6xl">
            Thoughtful pieces for everyday life.
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted">
            Explore the newest additions, selected for your store.
          </p>
        </Container>
      </section>
      <section>
        <Container className="py-12">
          <h2 className="font-heading text-2xl font-bold">Shop by category</h2>
          <p className="mt-8 text-muted">Browse categories from the navigation above.</p>
        </Container>
      </section>
      <section>
        <Container className="py-12">
          <h2 className="mb-8 font-heading text-2xl font-bold">New arrivals</h2>
          <ProductGrid products={data.items} locale={storefrontLocale()} />
        </Container>
      </section>
    </main>
  );
}
