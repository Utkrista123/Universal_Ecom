import Link from 'next/link';
import { requireProfile } from '../../lib/profile';
import { staffClient, errorCode, formatDate } from '../../lib/orders';
import { StatusBadge } from '../components/status-badge';
import { AdminHeader } from '../components/admin-header';

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const profile = await requireProfile();
  if (!profile.activeStore)
    return (
      <main className="admin-page">
        <AdminHeader profile={profile} />
        <p className="admin-notice">Choose a store to continue</p>
      </main>
    );
  const client = await staffClient();
  if (!client) return null;
  const fulfilmentStatus = ['PENDING', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'].includes(
    params.fulfilmentStatus ?? '',
  )
    ? (params.fulfilmentStatus as 'PENDING' | 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED')
    : undefined;
  const paymentStatus = ['UNPAID', 'PAID', 'REFUNDED'].includes(params.paymentStatus ?? '')
    ? (params.paymentStatus as 'UNPAID' | 'PAID' | 'REFUNDED')
    : undefined;
  const query = { limit: 20, cursor: params.cursor, fulfilmentStatus, paymentStatus, q: params.q };
  const result = await client.GET('/v1/staff/orders', { params: { query } });
  const message =
    result.response?.status === 429
      ? 'Too many requests. Wait a minute and try again.'
      : result.error
        ? errorCode(result.error, result.response?.status)
        : null;
  const queryWithoutCursor = new URLSearchParams();
  for (const key of ['fulfilmentStatus', 'paymentStatus', 'q'])
    if (params[key]) queryWithoutCursor.set(key, params[key]!);
  return (
    <main className="admin-page">
      <AdminHeader profile={profile} />
      <div className="admin-page-heading">
        <div>
          <p className="admin-eyebrow">Store orders</p>
          <h1>Orders</h1>
        </div>
        <Link href="/orders" className="admin-button admin-button-secondary">
          Refresh
        </Link>
      </div>
      {message && <p className="mb-4 rounded bg-amber-100 p-3">{message}</p>}
      <form className="admin-card order-filters">
        <input
          name="q"
          defaultValue={params.q}
          placeholder="Order number or email"
          className="admin-input"
        />
        <select
          name="fulfilmentStatus"
          defaultValue={params.fulfilmentStatus ?? ''}
          className="admin-input"
        >
          <option value="">All fulfilment</option>
          {['PENDING', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          name="paymentStatus"
          defaultValue={params.paymentStatus ?? ''}
          className="admin-input"
        >
          <option value="">All payment</option>
          {['UNPAID', 'PAID', 'REFUNDED'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button className="admin-button admin-button-primary">Apply filters</button>
      </form>
      <div className="admin-card orders-table-wrap">
        <table className="orders-table">
          <thead>
            <tr className="border-b">
              <th>Order</th>
              <th>Contact</th>
              <th>Fulfilment</th>
              <th>Payment</th>
              <th>Placed</th>
            </tr>
          </thead>
          <tbody>
            {(result.data?.items ?? []).map((order) => (
              <tr key={order.id}>
                <td>
                  <Link
                    prefetch={false}
                    className="font-semibold underline"
                    href={`/orders/${order.id}`}
                  >
                    #{order.orderNumber}
                  </Link>
                </td>
                <td>
                  {order.contactName}
                  <br />
                  <span className="text-slate-500">{order.contactEmail}</span>
                </td>
                <td>
                  <StatusBadge status={order.fulfilmentStatus} />
                </td>
                <td>
                  <StatusBadge status={order.paymentStatus} />
                </td>
                <td>{formatDate(order.placedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="orders-mobile-list">
          {(result.data?.items ?? []).map((order) => (
            <Link key={order.id} href={`/orders/${order.id}`} className="order-mobile-card">
              <div className="order-mobile-card-heading">
                <strong>#{order.orderNumber}</strong>
                <span>{formatDate(order.placedAt)}</span>
              </div>
              <p>{order.contactName}</p>
              <p className="admin-muted">{order.contactEmail}</p>
              <div className="order-mobile-statuses">
                <StatusBadge status={order.fulfilmentStatus} />
                <StatusBadge status={order.paymentStatus} />
              </div>
            </Link>
          ))}
        </div>
        {!result.data?.items.length && !message && (
          <p className="p-8 text-center text-slate-600">No orders match these filters.</p>
        )}
      </div>
      <nav className="admin-pagination">
        {params.cursor && (
          <Link href={`/orders?${queryWithoutCursor}`} className="rounded border px-3 py-2">
            Back to first page
          </Link>
        )}
        {result.data?.nextCursor && (
          <Link
            href={`/orders?${new URLSearchParams({ ...Object.fromEntries(queryWithoutCursor), cursor: result.data.nextCursor })}`}
            className="rounded border px-3 py-2"
          >
            Next page
          </Link>
        )}
      </nav>
    </main>
  );
}
