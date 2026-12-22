import { cookies } from 'next/headers';
import { Container, Price } from '@repo/ui';
import { storefrontClient, storefrontLocale } from '../../../lib/storefront-api';

export const dynamic = 'force-dynamic';
export default async function ConfirmationPage() {
  const slug = process.env.STORE_SLUG;
  if (slug !== 'store-a' && slug !== 'store-b')
    throw new Error('STORE_SLUG must be store-a or store-b.');
  const raw = (await cookies()).get(`order_confirmation_${slug}`)?.value;
  if (!raw) return <Friendly />;
  let saved: { orderId: string; confirmationToken: string };
  try {
    saved = JSON.parse(raw) as { orderId: string; confirmationToken: string };
  } catch {
    return <Friendly />;
  }
  const result = await storefrontClient().GET('/v1/checkout/orders/{orderId}', {
    params: {
      path: { orderId: saved.orderId },
      header: { 'X-Order-Token': saved.confirmationToken },
    },
  });
  if (result.error || !result.data) return <Friendly />;
  const order = result.data;
  const locale = storefrontLocale();
  return (
    <main>
      <Container className="py-10">
        <p className="text-sm text-muted">Order confirmed</p>
        <h1 className="mt-2 font-heading text-4xl font-bold">Thank you for your order</h1>
        <p className="mt-3">Order #{order.orderNumber}</p>
        <div className="mt-8 grid gap-8 lg:grid-cols-2">
          <section>
            <h2 className="font-heading text-xl font-bold">Items</h2>
            <div className="mt-4 space-y-4">
              {order.items.map((item, index) => (
                <div
                  key={`${item.sku}-${index}`}
                  className="flex justify-between gap-4 border-b border-line pb-3"
                >
                  <div>
                    <p className="font-semibold">{item.productTitle}</p>
                    <p className="text-sm text-muted">
                      {item.variantTitle} × {item.quantity}
                    </p>
                  </div>
                  <Price {...item.lineTotal} locale={locale} />
                </div>
              ))}
            </div>
          </section>
          <aside className="rounded-lg bg-surface p-5">
            <h2 className="font-heading text-xl font-bold">Delivery</h2>
            <p className="mt-3">
              {order.contact.name}
              <br />
              {order.shippingAddress.line1}
              <br />
              {order.shippingAddress.city}
            </p>
            <p className="mt-5 text-sm">
              Payment: {order.paymentStatus}
              <br />
              Status: {order.fulfilmentStatus}
            </p>
            <p className="mt-5 flex justify-between border-t border-line pt-3 font-bold">
              <span>Total</span>
              <Price {...order.totals.total} locale={locale} />
            </p>
          </aside>
        </div>
      </Container>
    </main>
  );
}
function Friendly() {
  return (
    <main>
      <Container className="py-16 text-center">
        <h1 className="font-heading text-3xl font-bold">We couldn’t find that order</h1>
        <p className="mt-3 text-muted">
          Your confirmation may have expired. Please check your order details or return to the
          store.
        </p>
        <a
          href="/"
          className="mt-6 inline-block rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground"
        >
          Return to store
        </a>
      </Container>
    </main>
  );
}
