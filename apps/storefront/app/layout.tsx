import Image from 'next/image';
import Link from 'next/link';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Container } from '@repo/ui';
import { createClient } from '@repo/sdk';
import './globals.css';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const client = createClient(env('API_URL'), env('STORE_KEY'));
  const { data } = await client.GET('/v1/store');
  return { title: data ? `${data.name} | Storefront` : 'Storefront' };
}

type Theme = {
  className: string;
  fallbackPrimary: string;
  description: string;
  shoppingWithUs: string[];
};
const themes: Record<string, Theme> = {
  'store-a': {
    className: 'theme-store-a',
    fallbackPrimary: '#3157A4',
    description: 'Everyday pieces, thoughtfully chosen for your next chapter.',
    shoppingWithUs: ['Cash on Delivery', 'Flat Rs 150 shipping', 'Free shipping over Rs 5,000'],
  },
  'store-b': {
    className: 'theme-store-b',
    fallbackPrimary: '#37685B',
    description: 'Useful goods with a clean look for everyday living.',
    shoppingWithUs: ['Cash on Delivery', 'Flat Rs 150 shipping'],
  },
};

function env(name: 'API_URL' | 'STORE_KEY' | 'STORE_SLUG'): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required storefront environment variable: ${name}`);
  return value;
}

function readableForeground(hex: string): string {
  const value = hex.replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(value)) return '#ffffff';
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  return r * 299 + g * 587 + b * 114 > 150000 ? '#101820' : '#ffffff';
}

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const configuredSlug = env('STORE_SLUG');
  const theme = themes[configuredSlug];
  if (!theme)
    throw new Error(`No storefront theme preset exists for STORE_SLUG=${configuredSlug}.`);
  const client = createClient(env('API_URL'), env('STORE_KEY'));
  const [{ data: store, error: storeError }, { data: categories, error: categoryError }] =
    await Promise.all([client.GET('/v1/store'), client.GET('/v1/storefront/categories')]);
  if (storeError || !store)
    throw new Error('The store profile could not be loaded. Check the API URL and store key.');
  if (store.slug !== configuredSlug)
    throw new Error(`STORE_SLUG=${configuredSlug} does not match API store slug=${store.slug}.`);
  if (categoryError || !categories) throw new Error('The store categories could not be loaded.');
  const primaryColor = store.settings.primaryColor ?? theme.fallbackPrimary;
  return (
    <html lang={store.defaultLocale}>
      <body
        className={theme.className}
        style={
          {
            '--color-primary-value': primaryColor,
            '--color-primary-foreground-value': readableForeground(primaryColor),
          } as React.CSSProperties
        }
      >
        <header className="border-b border-line bg-page">
          <Container className="flex min-h-16 items-center justify-between gap-4">
            <Link href="/" className="font-heading text-xl font-bold">
              {store.settings.logoUrl ? (
                <Image src={store.settings.logoUrl} alt={store.name} width={120} height={40} />
              ) : (
                store.name
              )}
            </Link>
            <nav aria-label="Categories" className="hidden gap-5 text-sm md:flex">
              {categories.map((category) => (
                <Link
                  key={category.slug}
                  href={`/products?category=${category.slug}`}
                  className="rounded py-2 hover:text-primary"
                >
                  {category.name}
                </Link>
              ))}
            </nav>
            <Link
              href="/cart"
              className="rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-primary"
            >
              Cart
            </Link>
          </Container>
        </header>
        {children}
        <footer className="mt-16 border-t border-line bg-surface">
          <Container className="grid grid-cols-1 gap-8 py-10 text-sm text-muted md:grid-cols-4">
            <div>
              <Link
                href="/"
                className="inline-block rounded font-heading text-lg font-bold text-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
              >
                {store.settings.logoUrl ? (
                  <Image src={store.settings.logoUrl} alt={store.name} width={120} height={40} />
                ) : (
                  store.name
                )}
              </Link>
              <p className="mt-3 max-w-xs">{theme.description}</p>
            </div>
            <div>
              <h2 className="font-heading font-bold text-ink">Shop</h2>
              <ul className="mt-3 space-y-2">
                <li>
                  <Link
                    href="/products"
                    className="rounded hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    All products
                  </Link>
                </li>
                {categories.map((category) => (
                  <li key={category.slug}>
                    <Link
                      href={`/products?category=${category.slug}`}
                      className="rounded hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                      {category.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h2 className="font-heading font-bold text-ink">Contact</h2>
              <address className="mt-3 space-y-2 not-italic">
                {store.settings.contactEmail && (
                  <p>
                    <span className="font-semibold text-ink">Email:</span>{' '}
                    <a
                      href={`mailto:${store.settings.contactEmail}`}
                      className="rounded hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                      {store.settings.contactEmail}
                    </a>
                  </p>
                )}
                {store.settings.contactPhone && (
                  <p>
                    <span className="font-semibold text-ink">Phone:</span>{' '}
                    <a
                      href={`tel:${store.settings.contactPhone}`}
                      className="rounded hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                      {store.settings.contactPhone}
                    </a>
                  </p>
                )}
              </address>
            </div>
            <div>
              <h2 className="font-heading font-bold text-ink">Shopping with us</h2>
              <ul className="mt-3 space-y-2">
                {theme.shoppingWithUs.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <p className="border-t border-line pt-5 text-xs md:col-span-4">
              © {new Date().getFullYear()} {store.name}
            </p>
          </Container>
        </footer>
      </body>
    </html>
  );
}
