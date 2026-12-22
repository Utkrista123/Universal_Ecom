import Link from 'next/link';
import { requireProfile } from '../../lib/profile';
import { staffClient, errorCode, formatDate } from '../../lib/orders';
import { StatusBadge } from '../components/status-badge';

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const profile = await requireProfile();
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
    <main className="mx-auto max-w-6xl p-8">
      <header className="mb-6 flex items-center justify-between">
        <div>
          <p className="text-sm text-slate-500">{profile.activeStore?.name}</p>
          <h1 className="text-2xl font-bold">Orders</h1>
        </div>
        <Link href="/orders" className="rounded border px-3 py-2">
          Refresh
        </Link>
      </header>
      {message && <p className="mb-4 rounded bg-amber-100 p-3">{message}</p>}
      <form className="mb-6 grid gap-3 rounded bg-white p-4 shadow sm:grid-cols-4">
        <input
          name="q"
          defaultValue={params.q}
          placeholder="Order number or email"
          className="rounded border p-2"
        />
        <select
          name="fulfilmentStatus"
          defaultValue={params.fulfilmentStatus ?? ''}
          className="rounded border p-2"
        >
          <option value="">All fulfilment</option>
          {['PENDING', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          name="paymentStatus"
          defaultValue={params.paymentStatus ?? ''}
          className="rounded border p-2"
        >
          <option value="">All payment</option>
          {['UNPAID', 'PAID', 'REFUNDED'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button className="rounded bg-slate-900 px-4 py-2 text-white">Apply filters</button>
      </form>
      <div className="overflow-x-auto rounded bg-white shadow">
        <table className="min-w-[700px] w-full text-left text-sm">
          <thead>
            <tr className="border-b">
              <th className="p-3">Order</th>
              <th className="p-3">Contact</th>
              <th className="p-3">Fulfilment</th>
              <th className="p-3">Payment</th>
              <th className="p-3">Placed</th>
            </tr>
          </thead>
          <tbody>
            {(result.data?.items ?? []).map((order) => (
              <tr key={order.id} className="border-b">
                <td className="p-3">
                  <Link
                    prefetch={false}
                    className="font-semibold underline"
                    href={`/orders/${order.id}`}
                  >
                    #{order.orderNumber}
                  </Link>
                </td>
                <td className="p-3">
                  {order.contactName}
                  <br />
                  <span className="text-slate-500">{order.contactEmail}</span>
                </td>
                <td className="p-3">
                  <StatusBadge status={order.fulfilmentStatus} />
                </td>
                <td className="p-3">
                  <StatusBadge status={order.paymentStatus} />
                </td>
                <td className="p-3">{formatDate(order.placedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!result.data?.items.length && !message && (
          <p className="p-8 text-center text-slate-600">No orders match these filters.</p>
        )}
      </div>
      <nav className="mt-6 flex gap-3">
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
