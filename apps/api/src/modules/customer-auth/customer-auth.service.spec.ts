import { describe, expect, it, vi } from 'vitest';
import { CustomerAuthService } from './customer-auth.service.js';

const customer = {
  id: '0193d5e0-6c48-7c22-84a1-923100000002',
  email: 't-user@example.test',
  name: 'Test',
  passwordHash: '$argon2id$hash',
  status: 'ACTIVE',
  failedLoginCount: 0,
  lockedUntil: null,
  phone: null,
  emailVerifiedAt: null,
  createdAt: new Date(),
};
type CustomerFixture = Omit<typeof customer, 'status' | 'lockedUntil'> & {
  status: string;
  lockedUntil: Date | null;
};

function setup(foundCustomer: CustomerFixture | null = customer, verifyResult = true) {
  const findFirst = vi.fn().mockResolvedValue(foundCustomer);
  const update = vi.fn().mockResolvedValue(customer);
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const sessionFindMany = vi.fn().mockResolvedValue([{ familyId: 'family-other' }]);
  const sessionUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
  const create = vi.fn().mockResolvedValue(customer);
  const db = {
    get db() {
      return {
        customer: { findFirst, update, updateMany },
        customerSession: { findMany: sessionFindMany },
      };
    },
    transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        lockCustomerSessionFamily: vi.fn().mockResolvedValue(undefined),
        customer: { findFirst, create, update },
        customerSession: { updateMany: sessionUpdateMany },
      }),
    ),
  };
  const passwords = {
    hash: vi.fn().mockResolvedValue('$argon2id$new'),
    verify: vi.fn().mockResolvedValue(verifyResult),
    verifyOrDummy: vi.fn().mockResolvedValue(verifyResult),
  };
  const sessions = {
    create: vi.fn().mockResolvedValue({ tokenType: 'Bearer' }),
    createInTransaction: vi.fn().mockResolvedValue({ tokenType: 'Bearer' }),
    refresh: vi.fn(),
    revokeFamilyByToken: vi.fn(),
    revokeCustomerSessions: vi.fn(),
  };
  const config = { settings: { LOGIN_MAX_FAILED_ATTEMPTS: 10, LOGIN_LOCK_MINUTES: 15 } };
  return {
    service: new CustomerAuthService(
      db as never,
      { requireStore: () => ({ id: '0193d5e0-6c48-7c22-84a1-923100000001' }) } as never,
      passwords as never,
      sessions as never,
      config as never,
    ),
    db,
    passwords,
    sessions,
    update,
    updateMany,
    sessionFindMany,
    sessionUpdateMany,
  };
}

describe('CustomerAuthService', () => {
  it('returns the same credential error for unknown, wrong-password, disabled, and locked accounts', async () => {
    const cases = [
      setup(null),
      setup(customer, false),
      setup({ ...customer, status: 'DISABLED' }, true),
      setup({ ...customer, lockedUntil: new Date(Date.now() + 60_000) }, true),
    ];
    const outcomes = await Promise.all(
      cases.map(async ({ service }) => {
        try {
          await service.login('t-user@example.test', 'incorrect-password');
          return null;
        } catch (error) {
          return {
            status: (error as { getStatus(): number }).getStatus(),
            response: (error as { getResponse(): unknown }).getResponse(),
          };
        }
      }),
    );
    expect(outcomes.every((outcome) => outcome?.status === 401)).toBe(true);
    expect(
      outcomes.map((outcome) => (outcome?.response as { errorCode: string }).errorCode),
    ).toEqual(Array(4).fill('INVALID_CREDENTIALS'));
    expect(cases[0]?.passwords.verifyOrDummy).toHaveBeenCalledWith(null, 'incorrect-password');
    expect(cases[2]?.passwords.verifyOrDummy).toHaveBeenCalledWith(null, 'incorrect-password');
    expect(cases[3]?.passwords.verifyOrDummy).toHaveBeenCalledWith(null, 'incorrect-password');
    expect(cases[3]?.updateMany).not.toHaveBeenCalled();
    expect(cases[1]?.updateMany).toHaveBeenCalled();
  });

  it('hashes before the registration transaction and creates customer and session inside it', async () => {
    const { service, db, passwords, sessions } = setup(null);
    await service.register({
      email: 't-new@example.test',
      password: 'Valid-Passphrase-923!',
      name: 'New',
    });
    expect(passwords.hash.mock.invocationCallOrder[0]).toBeLessThan(
      db.transaction.mock.invocationCallOrder[0] ?? 0,
    );
    expect(db.transaction).toHaveBeenCalledOnce();
    expect(sessions.createInTransaction).toHaveBeenCalledOnce();
  });

  it('resets failed-login state and creates a session on successful login', async () => {
    const { service, update, sessions } = setup(customer, true);
    await expect(service.login(customer.email, 'correct-password')).resolves.toMatchObject({
      tokenType: 'Bearer',
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: expect.any(Date),
        }),
      }),
    );
    expect(sessions.create).toHaveBeenCalledOnce();
  });

  it('rejects duplicate registration inside the transaction without creating rows', async () => {
    const { service, sessions } = setup(customer);
    await expect(
      service.register({ email: customer.email, password: 'Valid-Passphrase-923!', name: 'New' }),
    ).rejects.toMatchObject({ errorCode: 'EMAIL_ALREADY_REGISTERED' });
    expect(sessions.createInTransaction).not.toHaveBeenCalled();
  });

  it('maps a registration uniqueness race to EMAIL_ALREADY_REGISTERED', async () => {
    const { service, db } = setup(null);
    db.transaction.mockRejectedValue({ code: 'P2002' });
    await expect(
      service.register({ email: customer.email, password: 'Valid-Passphrase-923!', name: 'New' }),
    ).rejects.toMatchObject({ errorCode: 'EMAIL_ALREADY_REGISTERED' });
  });

  it('counts a wrong current password and revokes other families after a successful change', async () => {
    const wrong = setup(customer, false);
    await expect(
      wrong.service.changePassword(
        customer.id,
        'family-current',
        'wrong',
        'Strong-New-Passphrase-87!',
      ),
    ).rejects.toMatchObject({ errorCode: 'INVALID_CREDENTIALS' });
    expect(wrong.updateMany).toHaveBeenCalled();
    const success = setup(customer, true);
    await success.service.changePassword(
      customer.id,
      'family-current',
      'correct',
      'Strong-New-Passphrase-87!',
    );
    expect(success.db.transaction).toHaveBeenCalledOnce();
    expect(success.sessionFindMany).toHaveBeenCalledWith({
      where: { customerId: customer.id, familyId: { not: 'family-current' }, revokedAt: null },
      distinct: ['familyId'],
      orderBy: { familyId: 'asc' },
      select: { familyId: true },
    });
    expect(success.sessionUpdateMany).toHaveBeenCalledWith({
      where: { customerId: customer.id, familyId: { not: 'family-current' }, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('rejects a new password equal to the account email', async () => {
    const { service, passwords } = setup(customer, true);
    await expect(
      service.changePassword(customer.id, 'family-current', 'correct', customer.email),
    ).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });
    expect(passwords.hash).not.toHaveBeenCalled();
  });
});
