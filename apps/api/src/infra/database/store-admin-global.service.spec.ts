import { describe, expect, it, vi } from 'vitest';
import { AuditAction } from '../../generated/prisma/client.js';
import { StoreAdminGlobalService } from './store-admin-global.service.js';

describe('StoreAdminGlobalService audit metadata', () => {
  it('allows only action-specific keys and never forwards unknown metadata keys', () => {
    const service = new StoreAdminGlobalService({} as never);
    const create = vi.fn();
    const tx = { auditLog: { create } };
    expect(() =>
      service.recordAudit(tx as never, {
        action: AuditAction.PLATFORM_API_KEY_CREATED,
        actorUserId: 'actor',
        storeId: 'store',
        targetType: 'store_api_key',
        targetId: 'key',
        requestId: 'request',
        metadata: {
          keyPrefix: 'pk_12345678',
          name: 'Store key',
          plaintextKey: 'pk_SECRET',
        } as never,
      }),
    ).toThrow(/metadata key is not allowed/);
    expect(create).not.toHaveBeenCalled();
  });
});
