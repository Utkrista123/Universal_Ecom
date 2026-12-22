import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Container } from '@repo/ui';
import { storefrontClient, storefrontLocale } from '../../lib/storefront-api';
import { CheckoutForm } from '../../components/checkout-form';

function names() {
  const slug = process.env.STORE_SLUG;
  if (slug !== 'store-a' && slug !== 'store-b')
    throw new Error('STORE_SLUG must be store-a or store-b.');
  return { cart: `cart_${slug}`, idempotency: `checkout_idempotency_${slug}` };
}
export const dynamic = 'force-dynamic';
export default async function CheckoutPage() {
  const cookieNames = names();
  const jar = await cookies();
  const cartToken = jar.get(cookieNames.cart)?.value;
  const rawKey = jar.get(cookieNames.idempotency)?.value;
  if (!cartToken || !rawKey) redirect('/cart');
  let key: { cartId: string; key: string };
  try {
    key = JSON.parse(rawKey) as { cartId: string; key: string };
  } catch {
    redirect('/cart');
  }
  const result = await storefrontClient().GET('/v1/cart', {
    params: { header: { 'X-Cart-Token': cartToken } },
  });
  if (
    result.error ||
    !result.data ||
    result.data.id !== key.cartId ||
    !result.data.canCheckout ||
    result.data.items.length === 0
  )
    redirect('/cart');
  return (
    <main>
      <Container className="py-10">
        <h1 className="font-heading text-4xl font-bold">Checkout</h1>
        <p className="mt-3 text-muted">Complete your details. Payment is Cash on Delivery.</p>
        <div className="mt-8 rounded-lg border border-line p-4 md:p-6">
          <CheckoutForm summary={result.data.totals} locale={storefrontLocale()} />
        </div>
      </Container>
    </main>
  );
}
