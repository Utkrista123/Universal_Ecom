import Link from 'next/link';
import { requireProfile } from '../../../lib/profile';
import { staffClient, errorCode, formatDate } from '../../../lib/orders';
import { OrderActions } from '../order-actions';
import { StatusBadge } from '../../components/status-badge';

export default async function OrderDetail({ params }: { params: Promise<{ orderId: string }> }) {
  await requireProfile();
  const { orderId } = await params;
  const client = await staffClient();
  if (!client) return null;
  const result = await client.GET('/v1/staff/orders/{orderId}', { params: { path: { orderId } } });
  if (!result.data)
    return (
      <main className="mx-auto max-w-5xl p-8">
        <Link href="/orders" className="underline">
          Back to orders
        </Link>
        <p className="mt-6 rounded bg-amber-100 p-3">
          {result.response?.status === 429
            ? 'Too many requests. Wait a minute and try again.'
            : result.response?.status === 404
              ? 'Order not found.'
              : errorCode(result.error, result.response?.status)}
        </p>
      </main>
    );
  const order = result.data;
  return (
    <main className="mx-auto max-w-5xl p-8">
      <Link href="/orders" className="underline">
        Back to orders
      </Link>
      <header className="my-6">
        <h1 className="text-2xl font-bold">Order #{order.orderNumber}</h1>
        <p className="text-slate-500">{formatDate(order.placedAt)}</p>
      </header>
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="rounded bg-white p-5 shadow lg:col-span-2">
          <h2 className="mb-3 text-lg font-semibold">Status</h2>
          <p>
            Fulfilment: <StatusBadge status={order.fulfilmentStatus} />
          </p>
          <p>
            Payment: <StatusBadge status={order.paymentStatus} />
          </p>
          <div className="mt-4">
            <OrderActions orderId={order.id} status={order.fulfilmentStatus} />
          </div>
        </section>
        <section className="rounded bg-white p-5 shadow">
          <h2 className="mb-3 text-lg font-semibold">Contact</h2>
          <p>{order.contact.name}</p>
          <p>{order.contact.email}</p>
          <p>{order.contact.phone}</p>
          <h2 className="mb-3 mt-5 text-lg font-semibold">Address</h2>
          <pre className="whitespace-pre-wrap text-sm">
            {JSON.stringify(order.shippingAddress, null, 2)}
          </pre>
        </section>
        <section className="rounded bg-white p-5 shadow lg:col-span-2">
          <h2 className="mb-3 text-lg font-semibold">Lines and totals</h2>
          {order.items.map((item, index) => (
            <div key={`${item.sku}-${index}`} className="flex justify-between border-b py-2">
              <span>
                {item.productTitle} {item.variantTitle} × {item.quantity}
              </span>
              <span>
                {item.lineTotal.amount} {item.lineTotal.currency}
              </span>
            </div>
          ))}
          <p className="mt-4 text-right text-lg font-semibold">
            Total: {order.totals.total.amount} {order.totals.total.currency}
          </p>
        </section>
        <section className="rounded bg-white p-5 shadow">
          <h2 className="mb-3 text-lg font-semibold">Timeline</h2>
          {order.timeline.map((event, index) => (
            <div
              key={`${event.createdAt}-${index}`}
              className="border-l-2 border-slate-300 pb-4 pl-3 text-sm"
            >
              <p className="font-semibold">{event.toFulfilmentStatus ?? event.type}</p>
              <p>{event.note ?? ''}</p>
              <p className="text-slate-500">{formatDate(event.createdAt)}</p>
            </div>
          ))}
        </section>
      </div>
    </main>
  );
}
