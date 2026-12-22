import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createStaffClient, type StaffMeResponse } from '@repo/sdk';

export const ACCESS_COOKIE = 'ue_admin_access';
export const REFRESH_COOKIE = 'ue_admin_refresh';

export function apiUrl(): string {
  const value = process.env.API_URL;
  if (!value) throw new Error('Missing API_URL.');
  return value;
}

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  };
}

export async function getSession(): Promise<{ accessToken: string; me: StaffMeResponse } | null> {
  const jar = await cookies();
  const accessToken = jar.get(ACCESS_COOKIE)?.value;
  if (!accessToken) return null;
  const client = createStaffClient(apiUrl(), accessToken);
  const { data } = await client.GET('/v1/staff/auth/me');
  return data ? { accessToken, me: data } : null;
}

export async function requireSession() {
  const session = await getSession();
  if (!session) redirect('/login');
  return session;
}
