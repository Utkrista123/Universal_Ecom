import { logout, switchStore } from './actions';
import { requireSession } from '../lib/session';

export default async function AdminHome() {
  const session = await requireSession();
  if (session.kind === 'transient') {
    return (
      <main className="mx-auto max-w-4xl p-8">
        <section className="rounded-xl bg-white p-6 shadow">
          <h1 className="text-xl font-semibold">Admin temporarily unavailable</h1>
          <p className="mt-2 text-slate-600">Your session is still active. Please try again.</p>
        </section>
      </main>
    );
  }
  const { me } = session;
  const needsSelection = !me.activeStore || me.memberships.length > 1;
  return (
    <main className="mx-auto max-w-4xl p-8">
      <header className="mb-10 flex items-center justify-between">
        <div>
          <p className="text-sm text-slate-500">Merchant admin</p>
          <h1 className="text-2xl font-bold">{me.activeStore?.name ?? 'Choose a store'}</h1>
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
              defaultValue={me.activeStore?.id ?? ''}
            >
              <option value="" disabled>
                Select a store
              </option>
              {me.memberships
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
          <h2 className="text-lg font-semibold">Welcome, {me.user.name}</h2>
          <p className="mt-2 text-slate-600">Order management will be added in Phase 13b.</p>
        </section>
      )}
    </main>
  );
}
