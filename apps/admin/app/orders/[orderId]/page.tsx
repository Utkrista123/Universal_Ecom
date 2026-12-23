import Link from 'next/link';
import { requireProfile } from '../../../lib/profile';
import { staffClient, errorCode, formatDate } from '../../../lib/orders';
import { OrderActions } from '../order-actions';
import { StatusBadge } from '../../components/status-badge';
import { AdminHeader } from '../../components/admin-header';

export default async function OrderDetail({ params }: { params: Promise<{ orderId: string }> }) {
  const profile = await requireProfile();
  const { orderId } = await params;
  const client = await staffClient();
  if (!client) return null;
  const result = await client.GET('/v1/staff/orders/{orderId}', { params: { path: { orderId } } });
  if (!result.data)
    return (
      <main className="admin-page admin-detail-page">
        <AdminHeader profile={profile} />
        <Link href="/orders" className="admin-back-link">
          Back to orders
        </Link>
        <p className="admin-notice">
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
    <main className="admin-page admin-detail-page">
      <AdminHeader profile={profile} />
      <Link href="/orders" className="admin-back-link">
        Back to orders
      </Link>
      <header className="admin-page-heading detail-heading">
        <div>
          <p className="admin-eyebrow">Order details</p>
          <h1>Order #{order.orderNumber}</h1>
          <p className="admin-muted">{formatDate(order.placedAt)}</p>
        </div>
      </header>
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="admin-card lg:col-span-2">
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
        <section className="admin-card">
          <h2 className="mb-3 text-lg font-semibold">Contact</h2>
          <p>{order.contact.name}</p>
          <p>{order.contact.email}</p>
          <p>{order.contact.phone}</p>
          <h2 className="mb-3 mt-5 text-lg font-semibold">Address</h2>
          <pre className="whitespace-pre-wrap text-sm">
            {JSON.stringify(order.shippingAddress, null, 2)}
          </pre>
        </section>
        <section className="admin-card lg:col-span-2">
          <h2 className="detail-card-title">Items</h2>
          {order.items.map((item, index) => (
            <div key={`${item.sku}-${index}`} className="order-line">
              <span>
                {item.productTitle} {item.variantTitle} × {item.quantity}
              </span>
              <span>
                {item.lineTotal.amount} {item.lineTotal.currency}
              </span>
            </div>
          ))}
          <p className="order-total">
            Total: {order.totals.total.amount} {order.totals.total.currency}
          </p>
        </section>
        <section className="admin-card">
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
