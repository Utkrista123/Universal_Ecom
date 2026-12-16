import { describe, expect, it } from 'vitest';
import { TenantContextService } from './tenant-context.js';
import type { StoreProfile } from '../../modules/stores/store-profile.js';

function profile(slug: string): StoreProfile {
  return {
    id: slug,
    slug,
    name: slug,
    status: 'ACTIVE',
    currency: 'NPR',
    timezone: 'Asia/Kathmandu',
    defaultLocale: 'en',
    settings: {
      contactEmail: null,
      contactPhone: null,
      primaryColor: null,
      logoUrl: null,
      supportedLocales: ['en'],
    },
  };
}

describe('TenantContextService', () => {
  it('throws a safe programming error when no store is present', () => {
    const context = new TenantContextService();
    let thrown: unknown;

    try {
      context.requireStore();
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({ errorCode: 'INTERNAL_ERROR' });
  });

  it('keeps separate holders for concurrent asynchronous requests', async () => {
    const context = new TenantContextService();
    const readAfterDelay = (store: StoreProfile, delayMs: number) =>
      context.runWithContext(async () => {
        context.setStore(store);
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
        return context.requireStore().slug;
      });

    await expect(
      Promise.all([readAfterDelay(profile('store-a'), 5), readAfterDelay(profile('store-b'), 1)]),
    ).resolves.toEqual(['store-a', 'store-b']);
  });
});
