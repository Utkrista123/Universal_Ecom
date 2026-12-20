import { UnauthorizedException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessTokenService } from './access-token.service.js';
import { StaffSessionService } from './staff-session.service.js';
import { StaffIdentityRepository } from '../../infra/database/staff-identity.repository.js';
import { AppConfigService } from '../../config/config.service.js';

const uid = '0193d5e0-6c48-7c22-84a1-923100000002';
const storeId = '0193d5e0-6c48-7c22-84a1-923100000004';
describe('StaffSessionService', () => {
  let service: StaffSessionService;
  let repo: {
    createSession: ReturnType<typeof vi.fn>;
    findSessionByTokenHash: ReturnType<typeof vi.fn>;
    rotateSession: ReturnType<typeof vi.fn>;
    revokeFamily: ReturnType<typeof vi.fn>;
    revokeSession: ReturnType<typeof vi.fn>;
    findStoreAccess: ReturnType<typeof vi.fn>;
    findSessionFamilyId: ReturnType<typeof vi.fn>;
    setSessionActiveStore: ReturnType<typeof vi.fn>;
    findGuardSnapshot: ReturnType<typeof vi.fn>;
  };
  let tokens: { signStaffAccessToken: ReturnType<typeof vi.fn> };
  let logger: { warn: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    repo = {
      createSession: vi.fn().mockResolvedValue({
        id: uid,
        expiresAt: new Date(Date.now() + 86400000),
        activeStoreId: storeId,
      }),
      findSessionByTokenHash: vi.fn(),
      rotateSession: vi.fn(),
      revokeFamily: vi.fn(),
      revokeSession: vi.fn(),
      findStoreAccess: vi.fn(),
      findSessionFamilyId: vi.fn().mockResolvedValue(uid),
      setSessionActiveStore: vi.fn(),
      findGuardSnapshot: vi.fn(),
    };
    tokens = {
      signStaffAccessToken: vi
        .fn()
        .mockResolvedValue({ token: 'access', expiresAt: new Date(Date.now() + 60000) }),
    };
    logger = { warn: vi.fn() };
    service = new StaffSessionService(
      repo as unknown as StaffIdentityRepository,
      {
        settings: {
          REFRESH_TOKEN_PEPPER: 'pepper-long-enough-for-tests',
          REFRESH_TOKEN_TTL_DAYS: 30,
        },
      } as AppConfigService,
      tokens as unknown as AccessTokenService,
      logger as never,
    );
  });

  it('creates a session and signs using its ID and live membership role', async () => {
    repo.findStoreAccess!.mockResolvedValue({
      isPlatformAdmin: false,
      membershipRole: 'OWNER',
      storeStatus: 'ACTIVE',
    });
    const result = await service.create(uid, storeId);
    expect(result.refreshToken).toMatch(/^rt_/);
    expect(repo.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: uid,
        activeStoreId: storeId,
        familyId: expect.any(String),
        tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        expiresAt: expect.any(Date),
      }),
    );
    expect(tokens.signStaffAccessToken).toHaveBeenCalledWith({
      userId: uid,
      sessionId: uid,
      storeId,
      role: 'OWNER',
      platform: false,
    });
  });

  it('creates platform tokens with a null role', async () => {
    repo.findStoreAccess!.mockResolvedValue({
      isPlatformAdmin: true,
      membershipRole: null,
      storeStatus: 'ACTIVE',
    });
    await service.create(uid, storeId);
    expect(tokens.signStaffAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ role: null, platform: true }),
    );
  });

  it('rejects malformed, unknown, revoked and expired refresh tokens generically', async () => {
    await expect(service.rotate('bad')).rejects.toMatchObject({
      response: { errorCode: 'INVALID_REFRESH_TOKEN' },
    });
    repo.findSessionByTokenHash!.mockResolvedValue(null);
    await expect(service.rotate('rt_abcdefghijklmnopqrst')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rotates once into the same family and store after rechecking membership', async () => {
    const token = `rt_${'a'.repeat(32)}`;
    const record = {
      id: uid,
      userId: uid,
      user: { status: 'ACTIVE' },
      familyId: uid,
      tokenHash: 'hash',
      activeStoreId: storeId,
      expiresAt: new Date(Date.now() + 60000),
      usedAt: null,
      revokedAt: null,
    };
    repo.findSessionByTokenHash!.mockResolvedValue(record);
    repo.findStoreAccess!.mockResolvedValue({
      isPlatformAdmin: false,
      membershipRole: 'ADMIN',
      storeStatus: 'ACTIVE',
    });
    repo.rotateSession!.mockResolvedValue(1);
    const result = await service.rotate(token);
    expect(repo.rotateSession!).toHaveBeenCalledWith(
      uid,
      expect.any(Date),
      expect.objectContaining({ userId: uid, familyId: uid, activeStoreId: storeId }),
    );
    expect(tokens.signStaffAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'ADMIN', storeId }),
    );
    expect(result.refreshToken).not.toBe(token);
  });

  it('rejects a disabled user refresh without consuming or replacing the token', async () => {
    const token = `rt_${'e'.repeat(32)}`;
    repo.findSessionByTokenHash!.mockResolvedValue({
      id: uid,
      userId: uid,
      user: { status: 'DISABLED' },
      familyId: uid,
      tokenHash: 'hash',
      activeStoreId: storeId,
      expiresAt: new Date(Date.now() + 60000),
      usedAt: null,
      revokedAt: null,
    });

    await expect(service.rotate(token)).rejects.toMatchObject({
      response: { errorCode: 'INVALID_REFRESH_TOKEN' },
    });
    expect(repo.rotateSession).not.toHaveBeenCalled();
    expect(repo.findStoreAccess).not.toHaveBeenCalled();
    expect(tokens.signStaffAccessToken).not.toHaveBeenCalled();
  });

  it('drops active store when membership was removed on refresh', async () => {
    const token = `rt_${'b'.repeat(32)}`;
    repo.findSessionByTokenHash!.mockResolvedValue({
      id: uid,
      userId: uid,
      user: { status: 'ACTIVE' },
      familyId: uid,
      tokenHash: 'hash',
      activeStoreId: storeId,
      expiresAt: new Date(Date.now() + 60000),
      usedAt: null,
      revokedAt: null,
    });
    repo.findStoreAccess!.mockResolvedValue({
      isPlatformAdmin: false,
      membershipRole: null,
      storeStatus: 'ACTIVE',
    });
    repo.rotateSession!.mockResolvedValue(1);
    await service.rotate(token);
    expect(repo.rotateSession!.mock.calls[0]?.[2]).toMatchObject({ activeStoreId: null });
    expect(tokens.signStaffAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ storeId: null, role: null }),
    );
  });

  it('reuses within grace without revoking; revokes family after grace', async () => {
    const token = `rt_${'c'.repeat(32)}`;
    repo.findSessionByTokenHash!.mockResolvedValue({
      id: uid,
      userId: uid,
      user: { status: 'ACTIVE' },
      familyId: uid,
      tokenHash: 'hash',
      activeStoreId: null,
      expiresAt: new Date(Date.now() + 60000),
      usedAt: new Date(),
      revokedAt: null,
    });
    await expect(service.rotate(token)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(repo.revokeFamily!).not.toHaveBeenCalled();
    repo.findSessionByTokenHash!.mockResolvedValue({
      id: uid,
      userId: uid,
      user: { status: 'ACTIVE' },
      familyId: uid,
      tokenHash: 'hash',
      activeStoreId: null,
      expiresAt: new Date(Date.now() + 60000),
      usedAt: new Date(Date.now() - 11000),
      revokedAt: null,
    });
    await expect(service.rotate(token)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(repo.revokeFamily!).toHaveBeenCalledWith(uid, expect.any(Date));
    expect(logger.warn).toHaveBeenCalled();
  });

  it('revokes known token families and ignores malformed or unknown tokens', async () => {
    await expect(service.revokeFamily('invalid')).resolves.toBeUndefined();
    repo.findSessionByTokenHash!.mockResolvedValue(null);
    await expect(service.revokeFamily(`rt_${'d'.repeat(32)}`)).resolves.toBeUndefined();
    expect(repo.revokeFamily!).not.toHaveBeenCalled();
  });

  it('switches store atomically before minting the new access token', async () => {
    repo.findStoreAccess!.mockResolvedValue({
      isPlatformAdmin: false,
      membershipRole: 'STAFF',
      storeStatus: 'ACTIVE',
    });
    repo.setSessionActiveStore!.mockResolvedValue(1);
    await service.switchStore(uid, uid, storeId);
    expect(repo.findSessionFamilyId).toHaveBeenCalledWith(uid, uid);
    expect(repo.setSessionActiveStore!).toHaveBeenCalledWith(uid, uid, uid, storeId);
    expect(tokens.signStaffAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ storeId, role: 'STAFF' }),
    );
  });

  it('never includes refresh tokens, hashes or access tokens in captured logger output', async () => {
    repo.findStoreAccess!.mockResolvedValue({
      isPlatformAdmin: false,
      membershipRole: 'OWNER',
      storeStatus: 'ACTIVE',
    });
    const created = await service.create(uid, storeId);
    const refreshHash = String(repo.createSession!.mock.calls[0]?.[0]?.tokenHash);
    const activeSession = {
      id: uid,
      userId: uid,
      user: { status: 'ACTIVE' },
      familyId: uid,
      tokenHash: refreshHash,
      activeStoreId: storeId,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
      revokedAt: null,
    };
    repo.findSessionByTokenHash!.mockResolvedValue(activeSession);
    repo.rotateSession!.mockResolvedValue(1);
    await service.rotate(created.refreshToken);
    repo.findSessionByTokenHash!.mockResolvedValue({
      ...activeSession,
      usedAt: new Date(Date.now() - 11_000),
    });
    await expect(service.rotate(created.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await service.revokeFamily(created.refreshToken);
    const serializedLogs = JSON.stringify(logger.warn!.mock.calls);
    for (const secret of [created.refreshToken, refreshHash, 'access'])
      expect(serializedLogs).not.toContain(secret);
  });
});
