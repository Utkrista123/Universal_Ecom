import createFetchClient from 'openapi-fetch';
import type { paths } from './openapi-types';

export type StaffLoginResponse = NonNullable<
  paths['/v1/staff/auth/login']['post']['responses'][200]['content']['application/json']
>;
export type StaffRefreshResponse = NonNullable<
  paths['/v1/staff/auth/refresh']['post']['responses'][200]['content']['application/json']
>;
export type StaffMeResponse = NonNullable<
  paths['/v1/staff/auth/me']['get']['responses'][200]['content']['application/json']
>;
export type StaffSwitchStoreResponse = NonNullable<
  paths['/v1/staff/auth/switch-store']['post']['responses'][200]['content']['application/json']
>;

export function createStaffClient(baseUrl: string, accessToken?: string) {
  const client = createFetchClient<paths>({
    baseUrl,
    fetch: (request: Request) => fetch(new Request(request, { cache: 'no-store' })),
  });
  client.use({
    async onRequest({ request }) {
      if (accessToken) request.headers.set('Authorization', `Bearer ${accessToken}`);
      return request;
    },
  });
  return client;
}
