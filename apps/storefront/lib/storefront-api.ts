import { createClient } from '@repo/sdk';

export function storefrontClient() {
  const apiUrl = process.env.API_URL;
  const storeKey = process.env.STORE_KEY;
  if (!apiUrl || !storeKey)
    throw new Error('API_URL and STORE_KEY are required to load the storefront.');
  return createClient(apiUrl, storeKey);
}

export function storefrontLocale() {
  return process.env.STOREFRONT_LOCALE ?? 'en-NP';
}

export function rupeesToPaisa(value: string | undefined): number | undefined {
  if (!value?.trim()) return undefined;
  const rupees = Number(value);
  if (!Number.isFinite(rupees) || rupees < 0) return undefined;
  return Math.round(rupees * 100);
}
