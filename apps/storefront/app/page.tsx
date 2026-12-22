import { Container, ProductGrid } from '@repo/ui';
import { storefrontClient, storefrontLocale } from '../lib/storefront-api';

const heroCopy = {
  'store-a': {
    eyebrow: 'New collection',
    heading: 'Thoughtful pieces for everyday life.',
    text: 'A considered edit of fashion and lifestyle essentials, made for your everyday.',
  },
  'store-b': {
    eyebrow: 'Smart living',
    heading: 'Useful technology, beautifully at home.',
    text: 'Find practical electronics and home essentials that make every room work better.',
  },
} as const;

export default async function HomePage() {
  const copy = process.env.STORE_SLUG === 'store-b' ? heroCopy['store-b'] : heroCopy['store-a'];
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
      <section className="bg-surface text-ink">
        <Container className="py-16 md:py-24">
          <p className="text-sm font-semibold uppercase tracking-wide text-muted">{copy.eyebrow}</p>
          <h1 className="mt-3 max-w-2xl font-heading text-4xl font-bold md:text-6xl">
            {copy.heading}
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted">{copy.text}</p>
          <a
            href="/products"
            className="mt-8 inline-flex rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground transition hover:-translate-y-px hover:opacity-90 active:translate-y-0"
          >
            Shop now
          </a>
        </Container>
      </section>
      <section className="home-category-section">
        <Container className="py-12">
          <h2 className="font-heading text-2xl font-bold">
            {process.env.STORE_SLUG === 'store-b'
              ? 'Make space for better'
              : 'Find your next favourite'}
          </h2>
          <p className="mt-4 max-w-xl text-muted">Browse categories from the navigation above.</p>
        </Container>
      </section>
      <section>
        <Container className="py-12">
          <h2 className="mb-8 font-heading text-2xl font-bold">
            {process.env.STORE_SLUG === 'store-b' ? 'Latest essentials' : 'New arrivals'}
          </h2>
          <ProductGrid products={data.items} locale={storefrontLocale()} />
        </Container>
      </section>
    </main>
  );
}
