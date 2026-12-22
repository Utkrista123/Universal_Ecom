import { login } from '../actions';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const message =
    error === 'rate-limited'
      ? 'Too many requests. Wait a minute and try again.'
      : error
        ? 'Invalid email or password.'
        : null;
  return (
    <main className="mx-auto mt-24 max-w-sm rounded-xl bg-white p-8 shadow">
      <h1 className="mb-6 text-2xl font-bold">Merchant admin</h1>
      {message && <p className="mb-4 text-red-700">{message}</p>}
      <form action={login} className="grid gap-4">
        <label>
          Email
          <input name="email" type="email" required className="mt-1 w-full rounded border p-2" />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            required
            className="mt-1 w-full rounded border p-2"
          />
        </label>
        <button className="rounded bg-slate-900 px-4 py-2 font-semibold text-white">Log in</button>
      </form>
    </main>
  );
}
