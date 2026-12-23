import Link from 'next/link';
import { requireProfile } from '../../../lib/profile';
import { staffClient, errorCode, formatDate } from '../../../lib/orders';
import { OrderActions } from '../order-actions';
import { StatusBadge } from '../../components/status-badge';
import { AdminHeader } from '../../components/admin-header';
import type { operations } from '@repo/sdk';

type OrderAddress =
  operations['StaffOrdersController_detail']['responses'][200]['content']['application/json']['shippingAddress'];

function formatAddressLines(name: string, address: OrderAddress): string[] {
  const countryName = new Intl.DisplayNames(['en'], { type: 'region' }).of(address.countryCode);
  const cityLine = [address.city, address.district].filter(Boolean).join(', ');
  const provinceLine = [address.province, address.postalCode].filter(Boolean).join(' ');
  return [
    name,
    address.line1,
    address.line2,
    cityLine,
    provinceLine,
    countryName ?? address.countryCode,
  ].filter((line): line is string => Boolean(line?.trim()));
}

export default async function OrderDetail({ params }: { params: Promise<{ orderId: string }> }) {
  const profile = await requireProfile();
  if (!profile.activeStore)
    return (
      <main className="admin-page admin-detail-page">
        <AdminHeader profile={profile} />
        <p className="admin-notice">Choose a store to continue</p>
      </main>
    );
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
  const addressLines = formatAddressLines(order.contact.name, order.shippingAddress);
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
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="admin-card lg:col-span-2">
          <h2 className="detail-card-title">Status</h2>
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
          <h2 className="detail-card-title">Customer and delivery</h2>
          <address className="order-address">
            {addressLines.map((line, index) => (
              <span key={`${line}-${index}`}>{line}</span>
            ))}
          </address>
          <div className="contact-links">
            <a href={`mailto:${order.contact.email}`}>Email: {order.contact.email}</a>
            <a href={`tel:${order.contact.phone}`}>Phone: {order.contact.phone}</a>
          </div>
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
        </section>
        <section className="admin-card">
          <h2 className="detail-card-title">Totals</h2>
          <div className="totals-list">
            <p>
              <span>Subtotal</span>
              <span>
                {order.totals.subtotal.amount} {order.totals.subtotal.currency}
              </span>
            </p>
            <p>
              <span>Shipping</span>
              <span>
                {order.totals.shipping.amount} {order.totals.shipping.currency}
              </span>
            </p>
            <p className="order-total">
              <span>Total</span>
              <span>
                {order.totals.total.amount} {order.totals.total.currency}
              </span>
            </p>
          </div>
        </section>
        <section className="admin-card">
          <h2 className="detail-card-title">Timeline</h2>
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
