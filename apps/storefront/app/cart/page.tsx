import { Container, Price } from '@repo/ui';
import { CartQuantityForm, RemoveCartForm } from '../../components/cart-forms';
import { storefrontClient, storefrontLocale } from '../../lib/storefront-api';
import { startCheckout } from '../cart-actions';

function cartCookieName() {
  const slug = process.env.STORE_SLUG;
  if (slug !== 'store-a' && slug !== 'store-b')
    throw new Error('STORE_SLUG must be store-a or store-b.');
  return `cart_${slug}`;
}
export default async function CartPage() {
  const token = (await (await import('next/headers')).cookies()).get(cartCookieName())?.value;
  if (!token) return <EmptyCart />;
  const result = await storefrontClient().GET('/v1/cart', {
    params: { header: { 'X-Cart-Token': token } },
  });
  if (result.error || !result.data) return <EmptyCart />;
  const cart = result.data;
  const locale = storefrontLocale();
  return (
    <main>
      <Container className="py-10">
        <h1 className="font-heading text-4xl font-bold">Your cart</h1>
        {cart.items.length === 0 ? (
          <EmptyCart />
        ) : (
          <>
            <div className="mt-8 space-y-5 rounded-lg border border-line p-4 md:p-6">
              {cart.items.map((item) => (
                <article
                  key={item.id}
                  className="grid gap-4 border-b border-line pb-5 md:grid-cols-[1fr_auto_auto]"
                >
                  <div>
                    <h2 className="font-semibold">{item.productTitle}</h2>
                    <p className="text-sm text-muted">{item.variantTitle}</p>
                    {item.issue && (
                      <p className="mt-2 text-sm font-semibold text-red-700">
                        {item.issue === 'OUT_OF_STOCK'
                          ? 'Sold out'
                          : item.issue === 'INSUFFICIENT_STOCK'
                            ? 'Not enough stock for this quantity'
                            : 'This item is unavailable'}
                      </p>
                    )}
                  </div>
                  <CartQuantityForm itemId={item.id} quantity={item.quantity} />
                  <div className="text-right">
                    <Price
                      amount={item.lineTotal.amount}
                      currency={item.lineTotal.currency}
                      locale={locale}
                    />
                    <RemoveCartForm itemId={item.id} />
                  </div>
                </article>
              ))}
            </div>
            <aside className="mt-10 max-w-md rounded-lg border border-line bg-surface p-6 shadow-sm">
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt>Subtotal</dt>
                  <dd>
                    <Price
                      amount={cart.totals.subtotal.amount}
                      currency={cart.totals.subtotal.currency}
                      locale={locale}
                    />
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt>Shipping</dt>
                  <dd>
                    <Price
                      amount={cart.totals.shipping.amount}
                      currency={cart.totals.shipping.currency}
                      locale={locale}
                    />
                  </dd>
                </div>
                <div className="flex justify-between border-t border-line pt-2 font-bold">
                  <dt>Total</dt>
                  <dd>
                    <Price
                      amount={cart.totals.total.amount}
                      currency={cart.totals.total.currency}
                      locale={locale}
                    />
                  </dd>
                </div>
              </dl>
              {cart.amountToFreeShipping && (
                <p className="mt-4 text-sm text-muted">
                  <Price
                    amount={cart.amountToFreeShipping.amount}
                    currency={cart.amountToFreeShipping.currency}
                    locale={locale}
                  />{' '}
                  left to free shipping.
                </p>
              )}
              <form action={startCheckout}>
                <button
                  disabled={!cart.canCheckout}
                  className="mt-5 w-full rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Checkout
                </button>
              </form>
              {!cart.canCheckout && (
                <p className="mt-2 text-sm text-red-700">
                  Resolve the unavailable items before checkout.
                </p>
              )}
            </aside>
          </>
        )}
      </Container>
    </main>
  );
}
function EmptyCart() {
  return (
    <main>
      <Container className="py-16 text-center">
        <h1 className="font-heading text-3xl font-bold">Your cart is empty</h1>
        <p className="mt-3 text-muted">Add something you love to get started.</p>
        <a
          href="/products"
          className="mt-6 inline-block rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground"
        >
          Browse products
        </a>
      </Container>
    </main>
  );
}
