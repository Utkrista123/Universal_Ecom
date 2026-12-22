import { NextResponse, type NextRequest } from 'next/server';
import { createStaffClient } from '@repo/sdk';
import { ACCESS_COOKIE, PROFILE_COOKIE, REFRESH_COOKIE } from './lib/session';

type Cached = { accessToken: string; refreshToken: string; expiresAt: number };
type RefreshResult = { result: Cached | null; status: number | null };
const refreshes = new Map<string, Promise<RefreshResult>>();

function decodeExpiry(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as {
      exp?: number;
    };
    return payload.exp ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export default async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === '/login' || request.nextUrl.pathname.startsWith('/_next'))
    return NextResponse.next();
  const access = request.cookies.get(ACCESS_COOKIE)?.value;
  const refresh = request.cookies.get(REFRESH_COOKIE)?.value;
  if (!access || !refresh) return NextResponse.redirect(new URL('/login', request.url));
  const expiry = decodeExpiry(access);
  if (!expiry || expiry - Date.now() > 60_000) return NextResponse.next();
  let pending = refreshes.get(refresh);
  if (!pending) {
    pending = createStaffClient(process.env.API_URL ?? 'http://localhost:4000')
      .POST('/v1/staff/auth/refresh', { body: { refreshToken: refresh } })
      .then(({ data, response }) => ({
        result: data
          ? {
              accessToken: data.accessToken,
              refreshToken: data.refreshToken,
              expiresAt: Date.now() + 10_000,
            }
          : null,
        status: response?.status ?? null,
      }))
      .catch(() => ({ result: null, status: null }));
    refreshes.set(refresh, pending);
    void pending.finally(() => setTimeout(() => refreshes.delete(refresh), 10_000));
  }
  const result = await pending;
  if (!result.result && result.status === 401) {
    const response = NextResponse.redirect(new URL('/login', request.url));
    response.cookies.delete(ACCESS_COOKIE);
    response.cookies.delete(REFRESH_COOKIE);
    response.cookies.delete(PROFILE_COOKIE);
    return response;
  }
  if (!result.result) {
    const headers = new Headers(request.headers);
    headers.set('x-admin-refresh-failed', 'transient');
    return NextResponse.next({ request: { headers } });
  }
  const headers = new Headers(request.headers);
  headers.set(
    'cookie',
    `${ACCESS_COOKIE}=${result.result.accessToken}; ${REFRESH_COOKIE}=${result.result.refreshToken}`,
  );
  const response = NextResponse.next({ request: { headers } });
  response.cookies.set(ACCESS_COOKIE, result.result.accessToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
  response.cookies.set(REFRESH_COOKIE, result.result.refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
