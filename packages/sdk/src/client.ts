import createFetchClient from 'openapi-fetch';
import type { paths } from './openapi-types';

export function createClient(baseUrl: string, storeKey: string) {
  const client = createFetchClient<paths>({
    baseUrl,
    fetch: (request: Request) => fetch(new Request(request, { cache: 'no-store' })),
  });
  client.use({
    async onRequest({ request }) {
      request.headers.set('X-Store-Key', storeKey);
      return request;
    },
  });
  return client;
}
