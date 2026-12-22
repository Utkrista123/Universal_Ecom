import { logout, switchStore } from './actions';
import { cookies } from 'next/headers';
import { decodeProfile, PROFILE_COOKIE } from '../lib/session';

export default async function AdminHome({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const profile = decodeProfile((await cookies()).get(PROFILE_COOKIE)?.value);
  const { error } = await searchParams;
  if (!profile)
    return (
      <main className="mx-auto max-w-4xl p-8">
        <p>Please log in again.</p>
      </main>
    );
  const needsSelection = !profile.activeStore || profile.memberships.length > 1;
  const notice =
    error === 'rate-limited'
      ? 'Too many requests. Wait a minute and try again.'
      : error === 'try-again'
        ? 'Something went wrong. Please try again.'
        : null;
  return (
    <main className="mx-auto max-w-4xl p-8">
      {notice && <p className="mb-6 rounded bg-amber-100 p-3 text-amber-900">{notice}</p>}
      <header className="mb-10 flex items-center justify-between">
        <div>
          <p className="text-sm text-slate-500">Merchant admin</p>
          <h1 className="text-2xl font-bold">{profile.activeStore?.name ?? 'Choose a store'}</h1>
        </div>
        <form action={logout}>
          <button className="rounded border px-3 py-2">Log out</button>
        </form>
      </header>
      {needsSelection && (
        <section className="rounded-xl bg-white p-6 shadow">
          <h2 className="mb-4 text-lg font-semibold">Select a store</h2>
          <form action={switchStore} className="flex gap-3">
            <select
              name="storeId"
              required
              className="rounded border p-2"
              defaultValue={profile.activeStore?.id ?? ''}
            >
              <option value="" disabled>
                Select a store
              </option>
              {profile.memberships
                .filter((membership) => membership.storeStatus === 'ACTIVE')
                .map((membership) => (
                  <option key={membership.storeId} value={membership.storeId}>
                    {membership.name} ({membership.role})
                  </option>
                ))}
            </select>
            <button className="rounded bg-slate-900 px-4 py-2 text-white">Continue</button>
          </form>
        </section>
      )}
      {!needsSelection && (
        <section className="rounded-xl bg-white p-6 shadow">
          <h2 className="text-lg font-semibold">Welcome, {profile.email}</h2>
          <p className="mt-2 text-slate-600">Order management will be added in Phase 13b.</p>
        </section>
      )}
    </main>
  );
}
