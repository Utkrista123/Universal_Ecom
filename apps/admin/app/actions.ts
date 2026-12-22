'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createStaffClient } from '@repo/sdk';
import { ACCESS_COOKIE, REFRESH_COOKIE, apiUrl, cookieOptions } from '../lib/session';

export async function login(formData: FormData) {
  const email = String(formData.get('email') ?? '');
  const password = String(formData.get('password') ?? '');
  const { data, error } = await createStaffClient(apiUrl()).POST('/v1/staff/auth/login', {
    body: { email, password },
  });
  if (error || !data) redirect('/login?error=invalid');
  const jar = await cookies();
  jar.set(ACCESS_COOKIE, data.accessToken, cookieOptions());
  jar.set(REFRESH_COOKIE, data.refreshToken, { ...cookieOptions(), maxAge: 60 * 60 * 24 * 30 });
  redirect('/');
}

export async function logout() {
  const jar = await cookies();
  const refreshToken = jar.get(REFRESH_COOKIE)?.value;
  if (refreshToken)
    await createStaffClient(apiUrl()).POST('/v1/staff/auth/logout', { body: { refreshToken } });
  jar.delete(ACCESS_COOKIE);
  jar.delete(REFRESH_COOKIE);
  redirect('/login');
}

export async function switchStore(formData: FormData) {
  const storeId = String(formData.get('storeId') ?? '');
  const jar = await cookies();
  const accessToken = jar.get(ACCESS_COOKIE)?.value;
  if (!accessToken) redirect('/login');
  const { data } = await createStaffClient(apiUrl(), accessToken).POST(
    '/v1/staff/auth/switch-store',
    { body: { storeId } },
  );
  if (!data) redirect('/login');
  jar.set(ACCESS_COOKIE, data.accessToken, cookieOptions());
  redirect('/');
}
