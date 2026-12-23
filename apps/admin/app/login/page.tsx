import { login } from '../actions';
import { LoginForm } from './login-form';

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
    <main className="login-page">
      <section className="login-card" aria-labelledby="login-heading">
        <div className="login-mark" aria-hidden="true">
          M
        </div>
        <p className="login-kicker">Merchant admin</p>
        <h1 id="login-heading">Merchant sign in</h1>
        <p className="login-description">Manage your store&apos;s orders.</p>
        {message && (
          <p className="login-error" role="alert">
            {message}
          </p>
        )}
        <LoginForm action={login} />
      </section>
    </main>
  );
}
