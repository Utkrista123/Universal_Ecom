import { cookies, headers } from 'next/headers';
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

type SessionResult =
  | { kind: 'ok'; accessToken: string; me: StaffMeResponse }
  | { kind: 'auth' }
  | { kind: 'transient' };

export async function getSession(): Promise<SessionResult> {
  const jar = await cookies();
  const accessToken = jar.get(ACCESS_COOKIE)?.value;
  if (!accessToken) return { kind: 'auth' };
  const client = createStaffClient(apiUrl(), accessToken);
  const result = await client.GET('/v1/staff/auth/me');
  if (result.data) return { kind: 'ok', accessToken, me: result.data };
  if ((await headers()).get('x-admin-refresh-failed') === 'transient') return { kind: 'transient' };
  return result.response?.status === 401 ? { kind: 'auth' } : { kind: 'transient' };
}

export async function requireSession() {
  const session = await getSession();
  if (session.kind === 'auth') redirect('/login');
  return session;
}
