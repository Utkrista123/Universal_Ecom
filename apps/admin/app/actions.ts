'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  ACCESS_COOKIE,
  PROFILE_COOKIE,
  REFRESH_COOKIE,
  apiUrl,
  cookieOptions,
  encodeProfile,
  profileFromMe,
} from '../lib/session';
import { createStaffClient } from '@repo/sdk';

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
  const me = await createStaffClient(apiUrl(), data.accessToken).GET('/v1/staff/auth/me');
  if (me.response?.status === 429) redirect('/login?error=rate-limited');
  if (me.response?.status === 401 || !me.data) {
    jar.delete(ACCESS_COOKIE);
    jar.delete(REFRESH_COOKIE);
    redirect('/login?error=invalid');
  }
  jar.set(PROFILE_COOKIE, encodeProfile(profileFromMe(me.data)), {
    ...cookieOptions(),
    maxAge: 60 * 60 * 24 * 30,
  });
  redirect('/orders');
}

export async function changeFulfilment(orderId: string, status: string, note: string | undefined) {
  const jar = await cookies();
  const accessToken = jar.get(ACCESS_COOKIE)?.value;
  if (!accessToken) redirect('/login');
  const result = await createStaffClient(apiUrl(), accessToken).PATCH(
    '/v1/staff/orders/{orderId}/fulfilment',
    { params: { path: { orderId } }, body: { status: status as never, ...(note ? { note } : {}) } },
  );
  if (result.response?.status === 401) {
    jar.delete(ACCESS_COOKIE);
    jar.delete(REFRESH_COOKIE);
    jar.delete(PROFILE_COOKIE);
    redirect('/login');
  }
  return {
    ok: Boolean(result.data),
    code:
      result.response?.status === 429
        ? 'RATE_LIMITED'
        : result.error && 'error' in result.error
          ? (result.error as { error?: { code?: string } }).error?.code
          : undefined,
  };
}

export async function logout() {
  const jar = await cookies();
  const refreshToken = jar.get(REFRESH_COOKIE)?.value;
  if (refreshToken)
    await createStaffClient(apiUrl()).POST('/v1/staff/auth/logout', { body: { refreshToken } });
  jar.delete(ACCESS_COOKIE);
  jar.delete(REFRESH_COOKIE);
  jar.delete(PROFILE_COOKIE);
  redirect('/login');
}

export async function switchStore(formData: FormData) {
  const storeId = String(formData.get('storeId') ?? '');
  const jar = await cookies();
  const accessToken = jar.get(ACCESS_COOKIE)?.value;
  if (!accessToken) redirect('/login');
  const result = await createStaffClient(apiUrl(), accessToken).POST(
    '/v1/staff/auth/switch-store',
    { body: { storeId } },
  );
  if (result.response?.status === 401) {
    jar.delete(ACCESS_COOKIE);
    jar.delete(REFRESH_COOKIE);
    jar.delete(PROFILE_COOKIE);
    redirect('/login');
  }
  if (result.response?.status === 429) redirect('/?error=rate-limited');
  if (!result.data) redirect('/?error=try-again');
  jar.set(ACCESS_COOKIE, result.data.accessToken, cookieOptions());
  const me = await createStaffClient(apiUrl(), result.data.accessToken).GET('/v1/staff/auth/me');
  if (me.response?.status === 401) {
    jar.delete(ACCESS_COOKIE);
    jar.delete(REFRESH_COOKIE);
    jar.delete(PROFILE_COOKIE);
    redirect('/login');
  }
  if (me.response?.status === 429) redirect('/?error=rate-limited');
  if (!me.data) redirect('/?error=try-again');
  jar.set(PROFILE_COOKIE, encodeProfile(profileFromMe(me.data)), {
    ...cookieOptions(),
    maxAge: 60 * 60 * 24 * 30,
  });
  redirect('/orders');
}
