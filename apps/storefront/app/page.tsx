import { createClient } from '@repo/sdk';

export const dynamic = 'force-dynamic';

function environment(name: 'API_URL' | 'STORE_KEY' | 'STORE_SLUG'): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required storefront environment variable: ${name}`);
  return value;
}

export default async function HomePage() {
  const client = createClient(environment('API_URL'), environment('STORE_KEY'));
  const { data, error } = await client.GET('/v1/store');
  if (error || !data) throw new Error('Store profile could not be loaded.');

  return (
    <main>
      <p>{environment('STORE_SLUG')}</p>
      <h1>{data.name}</h1>
      <p>Currency: {data.currency}</p>
    </main>
  );
}
