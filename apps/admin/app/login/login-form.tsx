'use client';

import { useState } from 'react';
import { useFormStatus } from 'react-dom';

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button className="login-submit" disabled={pending} type="submit">
      {pending ? 'Signing in...' : 'Sign in'}
    </button>
  );
}

export function LoginForm({ action }: { action: (formData: FormData) => void }) {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <form action={action} className="login-form">
      <label htmlFor="email">Email</label>
      <input id="email" name="email" type="email" autoComplete="email" required />

      <label htmlFor="password">Password</label>
      <input
        id="password"
        name="password"
        type={showPassword ? 'text' : 'password'}
        autoComplete="current-password"
        required
      />
      <label className="password-toggle">
        <input
          type="checkbox"
          checked={showPassword}
          onChange={(event) => setShowPassword(event.target.checked)}
        />
        Show password
      </label>

      <SubmitButton />
    </form>
  );
}
